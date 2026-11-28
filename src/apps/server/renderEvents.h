// Timed messages for an offline render (`--events`, local-docs/harness.md
// step 2): a page's or an OSC controller's messages at set times, so a
// render can press keys, turn knobs, and stomp footswitches. Has no JUCE
// dependency.

#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "pageMessages.h"

namespace server {

/// One message to deliver during a render.
struct timedMessage {
    double seconds = 0.0;               ///< When, from the render's start
    std::optional<std::uint16_t> port;  ///< The OSC port; none: the plan's page port
    oscBytes osc;                       ///< The message, as OSC
    std::string address;                ///< Its address, for reports
};

/// The messages of @p text, one JSON object a line:
/// `{"t": 0.5, "address": "/cutoff", "args": [1200]}`, with an optional
/// `"port"` (1 to 65535). Blank lines and lines starting with `#` are
/// skipped. Arguments take the types a page's messages take (numbers,
/// booleans, strings). Sorted by time, ties in file order. Nothing, with
/// @p error naming the line, when a line is not such an object.
std::optional<std::vector<timedMessage>> readEvents(std::string_view text, std::string& error);

}  // namespace server
