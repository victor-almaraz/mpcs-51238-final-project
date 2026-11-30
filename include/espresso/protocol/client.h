/// @file
/// Client side of the protocol: request IDs, timeouts and retries, IR
/// transfer, and delivery of unsolicited server messages
/// (`protocol.md` §3, §5, §6).

#pragma once

#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <espresso/protocol/jthread.h>
#include <espresso/protocol/messages.h>
#include <espresso/protocol/osc.h>
#include <espresso/protocol/udp.h>

namespace protocol {

/// How a client reaches the server and how long it waits for replies.
struct clientOptions {
    /// UDP port of the server on 127.0.0.1.
    std::uint16_t serverPort = defaultServerPort;
    /// Time to wait for each reply, in milliseconds.
    int timeoutMs = defaultTimeoutMs;
    /// Resends after the first attempt.
    int retries = defaultRetries;
};

/// Result of a request: the reply, or why there is none.
struct requestResult {
    /// The reply, if one arrived.
    std::optional<message> reply;
    /// Why no reply arrived, when reply is empty.
    std::string error;

    /// True for a reply other than `/fail`.
    bool ok() const { return reply && reply->address != address::fail; }
    /// The `/fail` code, if the reply is a failure.
    std::optional<errorCode> failCode() const;
    /// The `/fail` text, the error, or empty.
    std::string failText() const;
    /// The node or buffer a `/fail` names (`protocol.md` §5): its subject
    /// and ID, empty when it names none.
    planError failNames() const;
};

/// A client endpoint. request() blocks and may be called from one thread
/// at a time; a receiver thread routes replies and passes unsolicited
/// messages to the listener.
class client {
public:
    /// Receives server messages that are not replies to a request.
    using listener = std::function<void(const message&)>;

    /// Creates a client for @p options. @p unsolicited receives notifications and
    /// unsolicited failures, on the receiver thread.
    explicit client(clientOptions options = {}, listener unsolicited = {});
    /// When a `/hello` succeeded, sends `/notify 0` without waiting for the
    /// reply, so the server stops sending notifications to this client's
    /// port. Then stops the receiver thread.
    ~client();

    client(const client&) = delete;
    client& operator=(const client&) = delete;

    /// Binds a local socket and starts the receiver thread. Sets @p error
    /// and returns false on failure.
    bool open(std::string& error);

    /// Sends @p addr with a fresh request ID followed by @p args, and
    /// waits for the reply, retrying after each timeout (§3.2).
    requestResult request(std::string_view addr, std::vector<argument> args = {});

    /// As request(), with @p retries resends after the first attempt in
    /// place of the configured count.
    requestResult request(std::string_view addr, std::vector<argument> args, int retries);

    /// Sends a message that expects no reply.
    bool send(const message& m);

    /// Transfers @p payload as plan @p planId: `/ir.begin`, chunks, and
    /// `/ir.end`, resending missing chunks (§6). After every
    /// `chunksPerWindow` chunks it waits for `/synced`, so a burst never
    /// overflows a small server receive buffer. On failure, returns the
    /// error and, when the server named one, the failing node or buffer.
    std::optional<planError> submitIr(std::int32_t planId, std::string_view payload);

    /// Sends @p payload as a resource, named by its content hash, as
    /// submitIr() sends IR (m10.md §3.2.5). Returns an error, or none.
    std::optional<std::string> sendResource(std::string_view payload);

    /// Names @p payload by @p path (relative to the project's root, `/`
    /// separators) for the server: `/res.map`, and, when the server lacks
    /// the bytes, sendResource() and `/res.map` again. Returns an error, or
    /// none.
    std::optional<std::string> mapResource(const std::string& path, std::string_view payload);

    /// Forgets @p path's name on the server (`/res.unmap`). Returns an
    /// error, or none.
    std::optional<std::string> unmapResource(const std::string& path);

    /// Reads the resource @p hash from the server, chunk by chunk
    /// (`/res.get`), and checks its hash. Sets @p error and returns none on
    /// failure.
    std::optional<std::string> fetchResource(std::uint64_t hash, std::string& error);

    /// Time of the last datagram from the server.
    std::chrono::steady_clock::time_point lastHeard() const;

private:
    void receiveLoop(const udpSocket& socket, const espresso::stop_token& stop);

    // A payload sent in chunks: announced at begin, carried by chunk(index, bytes), checked at end, whose
    // reply lists chunks to resend at missing; key is the end message's argument after the request ID.
    struct chunked {
        std::string_view begin;
        std::string_view end;
        std::string_view missing;
        std::vector<argument> beginArgs;
        argument key;
        std::function<message(std::int32_t, std::string_view)> chunk;
        std::string_view payload;
    };
    std::optional<planError> transfer(const chunked& t);

    clientOptions options_;
    listener unsolicited_;
    std::optional<udpSocket> socket_;

    mutable std::mutex mutex_;
    std::condition_variable replied_;
    std::map<std::int32_t, std::optional<message>> waiting_;
    std::int32_t nextId_ = 1;
    std::chrono::steady_clock::time_point lastHeard_;
    bool greeted_ = false;  // a /hello succeeded, so the server remembers this client

    // Last, so it stops and joins before the members it uses are destroyed.
    espresso::jthread receiver_;
};

}  // namespace protocol
