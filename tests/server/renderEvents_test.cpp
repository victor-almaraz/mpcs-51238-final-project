// The timed messages of --render --events (local-docs/harness.md step 2).

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <string>
#include <utility>
#include <vector>

#include <espresso/protocol/osc.h>

#include "pageMessages.h"
#include "renderEvents.h"
#include "support/unwrap.h"
#include "webData.h"

using Catch::Matchers::ContainsSubstring;
using server::readEvents;

namespace {

protocol::message decoded(const server::oscBytes& b) { return support::unwrap(protocol::decode(b)); }

}  // namespace

TEST_CASE("events are one JSON object a line, sorted by time, ties in file order") {
    std::string error;
    const auto read = readEvents(R"(# a key, a knob, and a port of its own
{"t": 0.5, "address": "/note", "args": [60, 100]}

{"t": 0.25, "address": "/cutoff", "args": [1200.5]}
{"t": 0.5, "address": "/note", "args": [60, 0]}
{"t": 1, "address": "/go", "port": 9000}
)",
                                 error);
    const auto& events = support::unwrap(read);
    CHECK(error.empty());
    REQUIRE(events.size() == 4);
    CHECK(events[0].seconds == 0.25);
    CHECK(events[0].address == "/cutoff");
    CHECK_FALSE(events[0].port);
    CHECK(decoded(events[0].osc) == protocol::message{.address = "/cutoff", .args = {1200.5f}});
    // Two at 0.5 s keep their order: the key goes down, then up.
    CHECK(events[1].seconds == 0.5);
    CHECK(events[2].seconds == 0.5);
    CHECK(decoded(events[1].osc) == protocol::message{.address = "/note", .args = {60.0f, 100.0f}});
    CHECK(decoded(events[2].osc) == protocol::message{.address = "/note", .args = {60.0f, 0.0f}});
    CHECK(events[3].port == 9000);
    CHECK(decoded(events[3].osc) == protocol::message{.address = "/go", .args = {}});
}

TEST_CASE("web data is a document for the nodes that read a URL, at a time (m10.md 4.3)") {
    std::string error;
    const auto read = readEvents(R"({"t": 2, "web": "https://example.org/now", "data": {"temp": 20}}
{"t": 1, "web": "https://example.org/stream", "event": "edit", "data": [1, 2]}
)",
                                 error);
    const auto& events = support::unwrap(read);
    REQUIRE(events.size() == 2);
    const auto& stream = support::unwrap(events[0].web);
    CHECK(events[0].seconds == 1);
    CHECK(stream.url == "https://example.org/stream");
    CHECK(stream.event == "edit");
    CHECK(stream.text == "[1,2]");
    CHECK(support::unwrap(events[1].web).event == "message");  // a stream's default event
    CHECK(events[1].address == "https://example.org/now");     // reports name the URL
}

TEST_CASE("an events line that is not a timed message is refused with its line number") {
    const std::vector<std::pair<std::string, std::string>> bad = {
        {"[1, 2]", "line 1: not a JSON object"},
        {R"({"address": "/a"})", "line 1: \"t\" is a time"},
        {R"({"t": -1, "address": "/a"})", "line 1: \"t\" is a time"},
        {R"({"t": 0, "address": "a"})", "line 1: \"address\" is an OSC address"},
        {R"({"t": 0, "address": "/a", "args": 3})", "line 1: \"args\" is an array"},
        {R"({"t": 0, "address": "/a", "port": 0})", "line 1: \"port\" is a port"},
        {"{\"t\": 0, \"address\": \"/a\"}\n{oops", "line 2: not a JSON object"},
        {R"({"t": 0, "web": 3, "data": 1})", "line 1: \"web\" is a URL"},
        {R"({"t": 0, "web": "https://a"})", "line 1: web data needs \"data\""},
        {R"({"t": 0, "web": "https://a", "data": 1, "event": 2})", "line 1: \"event\" is an event's name"},
        {R"({"t": 0, "web": "https://a", "data": ")" + std::string(server::maxDocumentBytes, 'x') + R"("})",
         "line 1: the document is larger than a web source takes"},
    };
    for (const auto& [text, why] : bad) {
        INFO(text);
        std::string error;
        CHECK_FALSE(readEvents(text, error));
        CHECK_THAT(error, ContainsSubstring(why));
    }
}
