#include "renderEvents.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "pageMessages.h"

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
                       .address = address->get<std::string>()});
    }
    std::ranges::stable_sort(out, {}, &timedMessage::seconds);
    return out;
}

}  // namespace server
