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

TEST_CASE("an events line that is not a timed message is refused with its line number") {
    const std::vector<std::pair<std::string, std::string>> bad = {
        {"[1, 2]", "line 1: not a JSON object"},
        {R"({"address": "/a"})", "line 1: \"t\" is a time"},
        {R"({"t": -1, "address": "/a"})", "line 1: \"t\" is a time"},
        {R"({"t": 0, "address": "a"})", "line 1: \"address\" is an OSC address"},
        {R"({"t": 0, "address": "/a", "args": 3})", "line 1: \"args\" is an array"},
        {R"({"t": 0, "address": "/a", "port": 0})", "line 1: \"port\" is a port"},
        {"{\"t\": 0, \"address\": \"/a\"}\n{oops", "line 2: not a JSON object"},
    };
    for (const auto& [text, why] : bad) {
        INFO(text);
        std::string error;
        CHECK_FALSE(readEvents(text, error));
        CHECK_THAT(error, ContainsSubstring(why));
    }
}
