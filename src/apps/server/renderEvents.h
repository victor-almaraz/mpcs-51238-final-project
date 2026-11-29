// Timed messages for an offline render (`--events`, local-docs/harness.md
// step 2): a page's or an OSC controller's messages at set times, so a
// render can press keys, turn knobs, and stomp footswitches, and web data,
// so a piece that plays a web source renders without the network
// (m10.md §4.3). Has no JUCE dependency.

#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <espresso/primitives/io.h>

#include "pageMessages.h"

namespace server {

/// A document a web source would have received: a response, a
/// server-sent event's data, or a WebSocket message.
struct webDocument {
    std::string url;    ///< The URL of the nodes that read it
    std::string event;  ///< For a server-sent event stream: the event's name
    std::string text;   ///< The document, as JSON text
};

/// One message to deliver during a render.
struct timedMessage {
    double seconds = 0.0;               ///< When, from the render's start
    std::optional<std::uint16_t> port;  ///< The OSC port; none: the plan's page port
    oscBytes osc;                       ///< The message, as OSC
    std::string address;                ///< Its address, or a document's URL, for reports
    std::optional<webDocument> web;     ///< Web data in place of a message
};

/// The messages of @p text, one JSON object a line:
/// `{"t": 0.5, "address": "/cutoff", "args": [1200]}`, with an optional
/// `"port"` (1 to 65535), or web data: `{"t": 0.5, "web": URL, "data":
/// DOCUMENT}`, with an optional `"event"` name (default `message`). Blank
/// lines and lines starting with `#` are skipped. Arguments take the types a
/// page's messages take (numbers, booleans, strings). Sorted by time, ties in
/// file order. Nothing, with @p error naming the line, when a line is not
/// such an object.
std::optional<std::vector<timedMessage>> readEvents(std::string_view text, std::string& error);

/// Gives @p doc, at @p time, to every active web input whose URL is the
/// document's, read at its own fields as the web bridge reads what arrives
/// (io.md §8); a stream's node that reads another event is passed over.
/// Returns the number of nodes it reached.
std::size_t deliverWebDocument(primitives::ioHub& io, const webDocument& doc, double time);

}  // namespace server
