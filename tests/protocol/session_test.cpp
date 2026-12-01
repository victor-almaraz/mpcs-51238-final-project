#include <catch2/catch_test_macros.hpp>

#include <array>
#include <atomic>
#include <bit>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <espresso/protocol/client.h>
#include <espresso/protocol/crc32.h>
#include <espresso/protocol/irTransfer.h>
#include <espresso/protocol/jthread.h>
#include <espresso/protocol/messages.h>
#include <espresso/protocol/osc.h>
#include <espresso/protocol/resources.h>
#include <espresso/protocol/serverSession.h>
#include <espresso/protocol/udp.h>

#include "support/timing.h"
#include "support/unwrap.h"

using namespace protocol;

namespace {

class recordingEngine : public engine {
public:
    std::optional<planError> loadPlan(std::int32_t planId, std::string ir) override {
        if (ir == "bad") return planError::plain("bad IR");
        if (ir == "bad node")
            return planError{.message = "node n1: bad", .subject = failSubject::node, .id = "n1"};
        plans[planId] = std::move(ir);
        return std::nullopt;
    }
    bool hasPlan(std::int32_t planId) const override { return plans.contains(planId); }
    void play(std::int32_t planId, float, std::string_view quant) override {
        ++plays;
        lastQuant = std::string(quant);
        active = planId;
    }
    void stop(float) override { ++stops; }
    void setControl(std::int32_t index, float value) override { controls[index] = value; }
    float control(std::int32_t index) const override {
        const auto it = controls.find(index);
        return it == controls.end() ? 0.0f : it->second;
    }
    serverCounters counters() const override {
        serverCounters c;
        c.activePlan = active;
        c.xruns = 2;
        c.tempo = 96.0f;
        c.beat = 9.25;
        c.meter = 3;
        return c;
    }
    void quit() override { quitCalled = true; }

    std::map<std::int32_t, std::string> plans;
    std::map<std::int32_t, float> controls;
    int plays = 0;
    int stops = 0;
    std::int32_t active = 0;
    std::string lastQuant;
    bool quitCalled = false;
};

const endpoint alice{40001};
const endpoint bob{40002};

message msg(std::string_view addr, std::vector<argument> args) {
    return {.address = std::string(addr), .args = std::move(args)};
}

// The single reply to a request.
message one(const std::vector<outgoing>& out) {
    REQUIRE(out.size() == 1);
    return out[0].msg;
}

serverInfo info() {
    return {
        .serverVersion = "test-server 1", .metadataVersion = "meta-1", .sampleRate = 48000, .blockSize = 256};
}

void hello(serverSession& s, endpoint who, std::int32_t id = 1) {
    REQUIRE(one(s.handle(msg(address::hello, {id, std::string("c"), std::string("meta-1")}), who))
                .address == address::helloOk);
}

constexpr std::int32_t code(errorCode c) { return static_cast<std::int32_t>(c); }

// Submits @p payload from alice as plan @p plan in one chunk, under request
// IDs @p request and the next; the reply to /ir.end.
message submitOne(serverSession& s, std::int32_t request, std::int32_t plan, const std::string& payload) {
    s.handle(msg(address::irBegin, {request, plan, static_cast<std::int64_t>(payload.size()), std::int32_t{1},
                                    std::bit_cast<std::int32_t>(crc32(payload))}),
             alice);
    s.handle(msg(address::irChunk, {plan, std::int32_t{0}, blob{{payload.begin(), payload.end()}}}), alice);
    return one(s.handle(msg(address::irEnd, {request + 1, plan}), alice));
}

} // namespace

TEST_CASE("clients must send /hello first (protocol.md 4.1)", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    auto r = one(s.handle(msg(address::status, {std::int32_t{5}}), alice));
    CHECK(r.address == address::fail);
    CHECK(r.int32(0) == 5);
    CHECK(r.int32(1) == code(errorCode::notConnected));

    r = one(s.handle(
        msg(address::hello, {std::int32_t{6}, std::string("0.1"), std::string("meta-1")}), alice));
    CHECK(r == msg(address::helloOk, {std::int32_t{6}, std::string("test-server 1"),
                                      std::int32_t{48000}, std::int32_t{256}}));
    CHECK(s.isConnected(alice));
    CHECK_FALSE(s.isConnected(bob));
    CHECK(one(s.handle(msg(address::sync, {std::int32_t{7}}), alice)) ==
          msg(address::synced, {std::int32_t{7}}));
}

TEST_CASE("a metadata version mismatch fails /hello (protocol.md 4.2)", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    const auto r = one(s.handle(
        msg(address::hello, {std::int32_t{1}, std::string("0.1"), std::string("meta-0")}), alice));
    CHECK(r.int32(1) == code(errorCode::versionMismatch));
    CHECK(std::string(support::unwrap(r.string(2))).find("meta-0") != std::string::npos);
    CHECK_FALSE(s.isConnected(alice));
}

TEST_CASE("repeated request IDs get the original reply once (protocol.md 3.3)",
          "[protocol][session]") {
    recordingEngine e;
    e.plans[4] = "{}";
    serverSession s(info(), e);
    hello(s, alice);
    const auto play =
        msg(address::play, {std::int32_t{2}, std::int32_t{4}, 0.05f, std::string("bar")});
    const auto first = one(s.handle(play, alice));
    const auto again = one(s.handle(play, alice));
    CHECK(first == msg(address::done, {std::int32_t{2}}));
    CHECK(again == first);
    CHECK(e.plays == 1);
    CHECK(e.lastQuant == "bar");
}

TEST_CASE("session validates addresses and arguments", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    auto codeOf = [&](const message& m) { return one(s.handle(m, alice)).int32(1); };
    CHECK(codeOf(msg("/nope", {std::int32_t{3}})) == code(errorCode::unknownAddress));
    CHECK(codeOf(msg(address::play, {std::int32_t{4}, std::string("x")})) ==
          code(errorCode::malformedArguments));
    CHECK(codeOf(msg(address::play,
                     {std::int32_t{5}, std::int32_t{1}, 0.0f, std::string("half")})) ==
          code(errorCode::malformedArguments));
    CHECK(codeOf(msg(address::play,
                     {std::int32_t{6}, std::int32_t{99}, 0.0f, std::string("none")})) ==
          code(errorCode::unknownPlan));
    CHECK(codeOf(msg(address::status, {})) == code(errorCode::malformedArguments));

    CHECK(s.handleDatagram(std::vector<std::uint8_t>{1, 2, 3}, alice).empty());
    CHECK(s.droppedDatagrams() == 1);
}

TEST_CASE("IR transfer through the session (protocol.md 6)", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    const std::string payload(40'000, 'q');
    const auto chunks = splitChunks(payload);
    auto chunk = [&](std::int32_t i) {
        const auto c = chunks[static_cast<std::size_t>(i)];
        return msg(address::irChunk,
                   {std::int32_t{3}, i, blob{std::vector<std::uint8_t>(c.begin(), c.end())}});
    };
    const auto crc = std::bit_cast<std::int32_t>(crc32(payload));
    CHECK(one(s.handle(msg(address::irBegin, {std::int32_t{10}, std::int32_t{3},
                                              std::int64_t{40'000}, std::int32_t{2}, crc}),
                       alice))
              .address == address::done);
    CHECK(s.handle(chunk(1), alice).empty());  // chunks get no reply

    auto r = one(s.handle(msg(address::irEnd, {std::int32_t{11}, std::int32_t{3}}), alice));
    CHECK(r == msg(address::irMissing, {std::int32_t{11}, std::int32_t{3}, std::int32_t{0}}));
    s.handle(chunk(0), alice);
    r = one(s.handle(msg(address::irEnd, {std::int32_t{12}, std::int32_t{3}}), alice));
    CHECK(r.address == address::done);
    CHECK(e.plans.at(3) == payload);

    // Invalid IR is reported with code 7.
    r = submitOne(s, 13, 4, "bad");
    CHECK(r.int32(1) == code(errorCode::irInvalid));
    CHECK(r.args.size() == 3);  // a failure of the whole plan names nothing more
}

TEST_CASE("a resource is sent, checked by its hash, and named by a path (m10.md 3.2.5)",
          "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    const std::string wav = "RIFF....WAVEfmt ";
    const auto hash = std::bit_cast<std::int64_t>(contentHash(wav));
    // Mapping bytes the server lacks asks for them.
    auto r =
        one(s.handle(msg(address::resMap, {std::int32_t{2}, std::string("samples/c4.wav"), hash}), alice));
    CHECK(r == msg(address::resNeed, {std::int32_t{2}, hash}));
    auto args = resBeginArgs(wav);
    args.insert(args.begin(), std::int32_t{3});
    CHECK(one(s.handle(msg(address::resBegin, args), alice)).address == address::done);
    CHECK(one(s.handle(msg(address::resEnd, {std::int32_t{4}, hash}), alice)) ==
          msg(address::resMissing, {std::int32_t{4}, hash, std::int32_t{0}}));
    CHECK(s.handle(resChunkMessage(std::bit_cast<std::uint64_t>(hash), 0, wav), alice).empty());
    CHECK(one(s.handle(msg(address::resEnd, {std::int32_t{5}, hash}), alice)).address == address::done);
    CHECK(one(s.handle(msg(address::resMap, {std::int32_t{6}, std::string("samples/c4.wav"), hash}), alice))
              .address == address::done);
    REQUIRE(s.resources()->read("samples/c4.wav") != nullptr);
    CHECK(*s.resources()->read("samples/c4.wav") == wav);

    // Bytes whose hash is not the one announced are refused.
    const std::string other = "other bytes";
    std::vector<argument> lie = {std::int32_t{7}, std::bit_cast<std::int64_t>(contentHash("x")),
                                 static_cast<std::int64_t>(other.size()), std::int32_t{1},
                                 std::bit_cast<std::int32_t>(crc32(other))};
    s.handle(msg(address::resBegin, lie), alice);
    s.handle(resChunkMessage(contentHash("x"), 0, other), alice);
    r = one(s.handle(msg(address::resEnd, {std::int32_t{8}, std::bit_cast<std::int64_t>(contentHash("x"))}),
                     alice));
    CHECK(r.address == address::fail);
    CHECK(r.int32(1) == code(errorCode::resourceInvalid));
}

TEST_CASE("a plan refused at one node names it after the message (protocol.md 5)", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    const auto r = submitOne(s, 2, 6, "bad node");
    CHECK(r.address == address::fail);
    CHECK(r.string(2) == "node n1: bad");
    CHECK(r.string(3) == "node");
    CHECK(r.string(4) == "n1");
}

TEST_CASE("notifications go to subscribed clients only (protocol.md 5)", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    hello(s, bob);
    CHECK(s.countersMessages().empty());
    s.handle(msg(address::notify, {std::int32_t{2}, std::int32_t{1}}), alice);
    const auto out = s.countersMessages();
    REQUIRE(out.size() == 1);
    CHECK(out[0].to == alice);
    CHECK(out[0].msg.address == address::counters);
    CHECK(out[0].msg.int32(1) == 2);  // xruns
    s.handle(msg(address::notify, {std::int32_t{3}, std::int32_t{0}}), alice);
    CHECK(s.broadcast(msg(address::planActive, {std::int32_t{1}})).empty());
}

TEST_CASE("/counters carries tempo and beat position and meter after the counters (protocol.md 5)",
          "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    s.handle(msg(address::notify, {std::int32_t{2}, std::int32_t{1}}), alice);
    const auto out = s.countersMessages();
    REQUIRE(out.size() == 1);
    // Encoded and decoded as the client receives it.
    const message m = support::unwrap(decode(encode(out[0].msg)));
    CHECK(m.tags() == "iiiiffdiiii");  // then threads and waited blocks; this engine reports no thread loads
    CHECK(m.int32(1) == 2);  // missed deadlines, xruns, drops, overflows, load
    CHECK(m.float32(5) == 96.0f);
    CHECK(m.float64(6) == 9.25);
    CHECK(m.int32(7) == 3);
    CHECK(m.int32(8) == 0);  // I/O errors (io.md 10.3)
    CHECK(m.int32(9) == 1);  // threads (threads.md 8)
    CHECK(m.int32(10) == 0);
}

TEST_CASE("controls and quit", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    CHECK(s.handle(msg(address::controlSet, {std::int32_t{3}, 0.5f, std::int32_t{4}, 1.5f}), alice)
              .empty());
    CHECK(one(s.handle(msg(address::controlGet, {std::int32_t{2}, std::int32_t{4}}), alice)) ==
          msg(address::controlValue, {std::int32_t{2}, std::int32_t{4}, 1.5f}));
    CHECK(one(s.handle(msg(address::quit, {std::int32_t{9}}), alice)).address == address::done);
    CHECK(e.quitCalled);
}

TEST_CASE("client and session over loopback UDP", "[protocol][client]") {
    recordingEngine e;
    serverSession session(info(), e);
    std::string error;
    auto server = support::unwrap(udpSocket::bind(0, error));
    std::atomic<int> dropFirstEnd{1};
    std::mutex sessionMutex;
    espresso::jthread loop([&](const espresso::stop_token& stop) {
        while (!stop.stop_requested()) {
            auto d = server.receive(10);
            if (!d) continue;
            std::scoped_lock lock(sessionMutex);
            const auto m = decode(d->bytes);
            // Lose the first /ir.end to exercise the retry path.
            if (m && m->address == address::irEnd && dropFirstEnd-- > 0) continue;
            for (const auto& o : session.handleDatagram(d->bytes, d->from)) {
                server.send(encode(o.msg), o.to);
            }
        }
    });

    std::mutex seenMutex;
    std::vector<message> unsolicited;
    client c({.serverPort = server.port(), .timeoutMs = support::replyTimeoutMs, .retries = 3},
             [&](const message& m) {
                 std::scoped_lock lock(seenMutex);
                 unsolicited.push_back(m);
             });
    REQUIRE(c.open(error));

    auto h = c.request(address::hello, {std::string("client"), std::string("meta-1")});
    REQUIRE(h.ok());
    CHECK(support::unwrap(h.reply).string(1) == "test-server 1");
    REQUIRE(c.request(address::notify, {std::int32_t{1}}).ok());

    std::string payload;
    for (int i = 0; i < 150'000; ++i) payload.push_back(static_cast<char>(i % 251));
    CHECK_FALSE(c.submitIr(5, payload));
    {
        std::scoped_lock lock(sessionMutex);
        CHECK(e.plans.at(5) == payload);
    }
    CHECK(c.request(address::play, {std::int32_t{5}, 0.05f, std::string("none")}).ok());
    const auto bad = c.request(address::play, {std::int32_t{6}, 0.05f, std::string("none")});
    CHECK(bad.failCode() == errorCode::unknownPlan);

    {
        std::scoped_lock lock(sessionMutex);
        for (const auto& o : session.broadcast(msg(address::planActive, {std::int32_t{5}}))) {
            server.send(encode(o.msg), o.to);
        }
    }
    support::waitUntil([&] {
        std::scoped_lock lock(seenMutex);
        return !unsolicited.empty();
    });
    {
        std::scoped_lock lock(seenMutex);
        REQUIRE(unsolicited.size() == 1);
        CHECK(unsolicited[0] == msg(address::planActive, {std::int32_t{5}}));
    }
    // loop stops and joins when it goes out of scope, before the session
    // and the socket it uses, which are declared before it.
}

TEST_CASE("requests fail after the retries when no server answers (protocol.md 3.2)",
          "[protocol][client]") {
    // Bound, so nothing else takes the port, but never replies.
    const auto unused = support::unwrap(udpSocket::bind(0));
    client c({.serverPort = unused.port(), .timeoutMs = 10, .retries = 2});
    std::string openError;
    REQUIRE(c.open(openError));
    const auto start = std::chrono::steady_clock::now();
    const auto r = c.request(address::sync);
    CHECK_FALSE(r.reply);
    CHECK(r.error.find("after 3 attempts") != std::string::npos);
    CHECK(std::chrono::steady_clock::now() - start >= std::chrono::milliseconds(30));
    // A request may give its own retry count.
    CHECK(c.request(address::sync, {}, 0).error.find("after 1 attempts") != std::string::npos);
}

TEST_CASE("sockets report the receive buffer the system granted (protocol.md 6.1)", "[protocol][udp]") {
    auto socket = support::unwrap(udpSocket::bind(0));
    // At least the 64 KiB floor of the request; Linux may grant less than
    // requested, which the server reports with --verbose.
    CHECK(socket.receiveBufferBytes() >= 64 * 1024);
    auto moved = udpSocket(std::move(socket));
    CHECK(moved.receiveBufferBytes() >= 64 * 1024);
}

TEST_CASE("/play and /stop refuse fades that are not finite, negative, or too long (protocol.md 4, 8)",
          "[protocol][session]") {
    recordingEngine e;
    e.plans[4] = "{}";
    serverSession s(info(), e);
    hello(s, alice);
    std::int32_t id = 10;
    auto play = [&](argument fade) {
        return one(s.handle(msg(address::play, {id++, std::int32_t{4}, std::move(fade), std::string("none")}),
                            alice));
    };
    auto stop = [&](argument fade) {
        return one(s.handle(msg(address::stop, {id++, std::move(fade)}), alice));
    };
    const std::vector<argument> refused = {
        std::numeric_limits<float>::quiet_NaN(),
        std::numeric_limits<float>::infinity(),
        -std::numeric_limits<float>::infinity(),
        -0.5f,
        maxFadeSeconds * 2.0f,
        1e300,  // a double that narrows to an infinite float
    };
    for (const auto& fade : refused) {
        CHECK(play(fade).int32(1) == code(errorCode::malformedArguments));
        CHECK(stop(fade).int32(1) == code(errorCode::malformedArguments));
    }
    CHECK(e.plays == 0);
    CHECK(e.stops == 0);
    CHECK(stop(maxFadeSeconds).address == address::done);
    CHECK(play(0.0f).address == address::done);
}

TEST_CASE("dropped datagrams are reported in the drops counter (protocol.md 2.4, 5)", "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    hello(s, alice);
    s.handle(msg(address::notify, {std::int32_t{2}, std::int32_t{1}}), alice);
    CHECK(s.handleDatagram(std::vector<std::uint8_t>{1, 2, 3}, alice).empty());
    CHECK(s.handleDatagram(std::vector<std::uint8_t>{1, 2, 3, 4}, alice).empty());
    // A type outside the message set does not decode (protocol.md 2.5).
    CHECK(s.handleDatagram(encode(msg(address::status, {std::int32_t{4}, boolean{.value = true}})), alice)
              .empty());
    const auto out = s.countersMessages();
    REQUIRE(out.size() == 1);
    CHECK(out[0].msg.int32(2) == 3);  // missed deadlines, xruns, drops, ...
    const auto status = one(s.handle(msg(address::status, {std::int32_t{3}}), alice));
    CHECK(status.int32(4) == 3);  // request ID, load, missed deadlines, xruns, drops, ...
}

TEST_CASE("the session forgets the least recently heard client beyond maxClients (protocol.md 3.3)",
          "[protocol][session]") {
    recordingEngine e;
    serverSession s(info(), e);
    const auto port = [](std::size_t n) { return endpoint{static_cast<std::uint16_t>(50000 + n)}; };
    for (std::size_t n = 0; n < maxClients; ++n) hello(s, port(n));
    // Client 0 speaks again, so client 1 is now the least recently heard.
    CHECK(one(s.handle(msg(address::sync, {std::int32_t{2}}), port(0))).address == address::synced);
    hello(s, port(maxClients));
    CHECK(s.clientCount() == maxClients);
    CHECK(s.isConnected(port(0)));
    CHECK_FALSE(s.isConnected(port(1)));
    CHECK(s.isConnected(port(maxClients)));
}

namespace {

// Runs @p session on @p socket on a thread, through a serverLink, until
// destroyed. Callers lock mutex to use the session.
struct loopbackServer {
    loopbackServer(udpSocket& socket, serverSession& session)
        : link(socket, session), thread([this](const espresso::stop_token& stop) {
              while (!stop.stop_requested()) {
                  const std::scoped_lock lock(mutex);
                  link.serveOnce(5);
              }
          }) {}

    std::mutex mutex;
    serverLink link;
    espresso::jthread thread;  // last: stops before the link
};

}  // namespace

TEST_CASE("a destroyed client turns its notifications off (protocol.md 5)", "[protocol][client]") {
    recordingEngine e;
    serverSession session(info(), e);
    auto socket = support::unwrap(udpSocket::bind(0));
    loopbackServer server(socket, session);
    const auto subscribers = [&] {
        const std::scoped_lock lock(server.mutex);
        return session.broadcast(msg(address::planActive, {std::int32_t{1}})).size();
    };
    {
        client c({.serverPort = socket.port(), .timeoutMs = support::replyTimeoutMs, .retries = 3});
        std::string error;
        REQUIRE(c.open(error));
        REQUIRE(c.request(address::hello, {std::string("client"), std::string("meta-1")}).ok());
        REQUIRE(c.request(address::notify, {std::int32_t{1}}).ok());
        CHECK(subscribers() == 1);
    }
    CHECK(support::waitUntil([&] { return subscribers() == 0; }));
}

TEST_CASE("a large IR crosses a server receive buffer that holds few chunks (protocol.md 6.1, 6.3)",
          "[protocol][client]") {
    recordingEngine e;
    serverSession session(info(), e);
    auto server = support::unwrap(udpSocket::bind(0));
    std::mutex sessionMutex;
    // Models a receive buffer that holds chunksPerWindow chunks while the
    // server is busy: chunks beyond that, since the server last handled
    // another message, are lost.
    espresso::jthread loop([&](const espresso::stop_token& stop) {
        std::size_t burst = 0;
        while (!stop.stop_requested()) {
            auto d = server.receive(10);
            if (!d) continue;
            const auto m = decode(d->bytes);
            if (m && m->address == address::irChunk) {
                if (++burst > chunksPerWindow) continue;
            } else {
                burst = 0;
            }
            const std::scoped_lock lock(sessionMutex);
            for (const auto& o : session.handleDatagram(d->bytes, d->from)) server.send(encode(o.msg), o.to);
        }
    });

    client c({.serverPort = server.port(), .timeoutMs = support::replyTimeoutMs, .retries = 3});
    std::string error;
    REQUIRE(c.open(error));
    REQUIRE(c.request(address::hello, {std::string("client"), std::string("meta-1")}).ok());
    // 40 chunks: without pacing, each of the 5 rounds delivers only
    // chunksPerWindow of them.
    std::string payload;
    for (std::size_t i = 0; i < 40 * maxChunkBytes; ++i) payload.push_back(static_cast<char>(i % 253));
    const auto failure = c.submitIr(8, payload);
    INFO((failure ? failure->message : ""));
    CHECK_FALSE(failure);
    const std::scoped_lock lock(sessionMutex);
    CHECK(e.plans.count(8) == 1);
}

TEST_CASE("a client maps a file, sending it once, over UDP (m10.md 3.2.5)", "[protocol][client]") {
    recordingEngine e;
    serverSession session(info(), e);
    auto server = support::unwrap(udpSocket::bind(0));
    std::mutex sessionMutex;
    espresso::jthread loop([&](const espresso::stop_token& stop) {
        while (!stop.stop_requested()) {
            auto d = server.receive(10);
            if (!d) continue;
            const std::scoped_lock lock(sessionMutex);
            for (const auto& o : session.handleDatagram(d->bytes, d->from)) server.send(encode(o.msg), o.to);
        }
    });
    client c({.serverPort = server.port(), .timeoutMs = support::replyTimeoutMs, .retries = 3});
    std::string error;
    REQUIRE(c.open(error));
    REQUIRE(c.request(address::hello, {std::string("client"), std::string("meta-1")}).ok());
    // Three chunks, then the same bytes under a second name, which needs no sending.
    std::string sample;
    for (std::size_t i = 0; i < 2 * maxChunkBytes + 100; ++i) sample.push_back(static_cast<char>(i % 251));
    CHECK_FALSE(c.mapResource("samples/glass.wav", sample));
    CHECK_FALSE(c.mapResource("samples/copy.wav", sample));
    const std::scoped_lock lock(sessionMutex);
    REQUIRE(session.resources()->read("samples/copy.wav") != nullptr);
    CHECK(*session.resources()->read("samples/copy.wav") == sample);
    CHECK(session.resources()->bytes() == sample.size());
}

TEST_CASE("serverLink answers, counts undecodable datagrams, and sends counters (protocol.md 2.4, 5)",
          "[protocol][session]") {
    recordingEngine e;
    serverSession session(info(), e);
    auto server = support::unwrap(udpSocket::bind(0));
    auto peer = support::unwrap(udpSocket::bind(0));
    std::vector<std::string> seen;
    std::vector<endpoint> malformedFrom;
    trafficLog log;
    log.onMessage = [&](std::string_view direction, endpoint, const message& m) {
        seen.push_back(std::string(direction) + m.address);
    };
    log.onMalformed = [&](endpoint from) { malformedFrom.push_back(from); };
    serverLink link(server, session, std::move(log));
    const endpoint to{server.port()};
    auto exchange = [&](const std::vector<std::uint8_t>& bytes) {
        REQUIRE(peer.send(bytes, to));
        REQUIRE(link.serveOnce(1000));
    };
    auto next = [&] {
        const auto d = support::unwrap(peer.receive(1000));
        return support::unwrap(decode(d.bytes));
    };

    exchange(encode(msg(address::hello, {std::int32_t{1}, std::string("c"), std::string("meta-1")})));
    CHECK(next().address == address::helloOk);
    exchange({1, 2, 3, 4});
    CHECK(malformedFrom == std::vector<endpoint>{endpoint{peer.port()}});
    exchange(encode(msg(address::notify, {std::int32_t{2}, std::int32_t{1}})));
    CHECK(next().address == address::done);

    const auto now = std::chrono::steady_clock::now();
    link.sendCountersIfDue(now);
    const auto counters = next();
    CHECK(counters.address == address::counters);
    CHECK(counters.int32(2) == 1);  // the undecodable datagram
    link.sendCountersIfDue(now);    // not due again yet
    CHECK_FALSE(peer.receive(20));
    CHECK(seen == std::vector<std::string>{"<-/hello", "->/hello.ok", "<-/notify", "->/done", "->/counters"});
    CHECK_FALSE(link.serveOnce(1));  // nothing waiting
}

namespace {

// Uses about @p frames × 32 KiB of stack.
int deepFrames(int frames) {
    std::array<volatile int, std::size_t{8} * 1024> page{};  // 32 KiB
    page[0] = frames;
    return frames == 0 ? page[0] : deepFrames(frames - 1) + page[0];
}

}  // namespace

TEST_CASE("a espresso::jthread has a stack of threadStackBytes on every platform") {
    static_assert(espresso::threadStackBytes >= std::size_t{4} << 20u);
    int result = -1;
    {
        espresso::jthread worker([&result] { result = deepFrames(128); });  // 4 MiB
    }
    CHECK(result == 128 * 129 / 2);
}

TEST_CASE("a UDP socket moved by assignment takes over the port and closes its own") {
    auto target = support::unwrap(protocol::udpSocket::bind(0));
    auto source = support::unwrap(protocol::udpSocket::bind(0));
    const auto port = source.port();
    target = std::move(source);
    CHECK(target.port() == port);
    auto rebound = protocol::udpSocket::bind(port);  // the port is still taken
    CHECK_FALSE(rebound.has_value());
}
