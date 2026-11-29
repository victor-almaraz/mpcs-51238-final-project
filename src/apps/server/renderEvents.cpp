#include "renderEvents.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include <espresso/primitives/io.h>

#include "pageMessages.h"
#include "webData.h"

namespace server {

std::optional<std::vector<timedMessage>> readEvents(std::string_view text, std::string& error) {
    std::vector<timedMessage> out;
    std::size_t lineNumber = 0;
    while (!text.empty()) {
        const auto end = text.find('\n');
        std::string_view line = text.substr(0, end);
        text = end == std::string_view::npos ? std::string_view{} : text.substr(end + 1);
        ++lineNumber;
        const auto first = line.find_first_not_of(" \t\r");
        if (first == std::string_view::npos || line[first] == '#') continue;
        const auto fail = [&](const std::string& why) {
            error = "line " + std::to_string(lineNumber) + ": " + why;
            return std::nullopt;
        };
        const auto j = nlohmann::json::parse(line, nullptr, false);
        if (!j.is_object()) return fail("not a JSON object");
        const auto t = j.find("t");
        if (t == j.end() || !t->is_number() || !std::isfinite(t->get<double>()) || t->get<double>() < 0.0)
            return fail("\"t\" is a time in seconds, 0 or more");
        if (const auto web = j.find("web"); web != j.end()) {
            if (!web->is_string() || web->get<std::string>().empty()) return fail("\"web\" is a URL");
            const auto data = j.find("data");
            if (data == j.end()) return fail("web data needs \"data\", the document");
            std::string event = "message";
            if (const auto e = j.find("event"); e != j.end()) {
                if (!e->is_string()) return fail("\"event\" is an event's name");
                event = e->get<std::string>();
            }
            std::string document = data->dump();
            if (document.size() > maxDocumentBytes)
                return fail("the document is larger than a web source takes (1 MiB)");
            out.push_back({.seconds = t->get<double>(),
                           .port = std::nullopt,
                           .osc = {},
                           .address = web->get<std::string>(),
                           .web = webDocument{
                               .url = web->get<std::string>(), .event = event, .text = std::move(document)}});
            continue;
        }
        const auto address = j.find("address");
        if (address == j.end() || !address->is_string() || !address->get<std::string>().starts_with('/'))
            return fail("\"address\" is an OSC address, starting with /");
        nlohmann::json message = nlohmann::json::array({*address});
        if (const auto args = j.find("args"); args != j.end()) {
            if (!args->is_array()) return fail("\"args\" is an array");
            for (const auto& a : *args) message.push_back(a);
        }
        std::optional<std::uint16_t> port;
        if (const auto p = j.find("port"); p != j.end()) {
            if (!p->is_number_integer() || p->get<std::int64_t>() < 1 || p->get<std::int64_t>() > 65535)
                return fail("\"port\" is a port from 1 to 65535");
            port = static_cast<std::uint16_t>(p->get<std::int64_t>());
        }
        // A page's message: the same conversion of arguments to OSC.
        std::string why;
        auto osc = messagesFromPage(nlohmann::json::array({message}).dump(), why);
        if (!osc || osc->size() != 1) return fail(why.empty() ? "not a message" : why);
        out.push_back({.seconds = t->get<double>(),
                       .port = port,
                       .osc = std::move(osc->front()),
                       .address = address->get<std::string>(),
                       .web = std::nullopt});
    }
    std::ranges::stable_sort(out, {}, &timedMessage::seconds);
    return out;
}

std::size_t deliverWebDocument(primitives::ioHub& io, const webDocument& doc, double time) {
    using primitives::portKind;
    const document parsed = parseDocument(doc.text);
    if (parsed.kind != documentKind::read) return 0;
    std::size_t reached = 0;
    for (const auto kind : {portKind::webIn, portKind::webStream, portKind::webSocket}) {
        // During a swap a node has two ports, oldest first: the newer one's
        // fields, which its node reads, are the ones read, once a node.
        std::map<std::string, std::shared_ptr<const primitives::webPort>> readers;
        for (auto& port : io.webInputs(kind)) {
            const auto& r = port->request();
            if (!port->active() || r.url != doc.url) continue;
            if (kind == portKind::webStream && !r.event.empty() && r.event != doc.event) continue;
            readers[std::string(port->owner())] = std::move(port);
        }
        for (const auto& [owner, port] : readers) {
            auto e = fieldsOf(parsed.json, fieldPointers(port->request().fields));
            e.frame.time = time;
            io.deliverWeb(kind, owner, e.frame);
            ++reached;
        }
    }
    return reached;
}

}  // namespace server
