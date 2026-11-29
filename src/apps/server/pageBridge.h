// The page bridge (io.md §12): an HTTP/1.1 listener on POSIX sockets and
// poll() that serves a project's front-end from `ui/` and carries OSC
// between its pages and the piece. No JUCE and no HTTP library.

#pragma once

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include <espresso/metadata/pageSpec.h>
#include <espresso/protocol/jthread.h>

#include "fileHandle.h"
#include "pageEndpoint.h"
#include "pageMessages.h"
#include "pagePlan.h"
#include "projectFiles.h"

namespace server {

/// Settings for a page bridge.
struct pageOptions {
    /// The project root, `--root`: pages are the files of its `ui/`, when
    /// files is null.
    std::filesystem::path root;
    /// The project's files: pages are those of its `ui/`, and clips those of
    /// its `clips/`.
    std::shared_ptr<projectFiles> files;
    /// The body of `/espresso.js` (io.md §12.9); empty answers 404.
    std::string helper;
    /// The body of `/espresso-ui.js` (ui.md §4); empty answers 404.
    std::string controls;
    /// Receives errors the control thread does not see, such as a port
    /// that cannot be listened on.
    std::function<void(std::string_view)> report;
    /// How often a socket is pinged; one that leaves two pings unanswered
    /// is closed (io.md §12.6).
    std::chrono::milliseconds pingInterval{10000};
    /// How long an HTTP connection may go with no bytes arriving or leaving;
    /// one that waits longer is closed, so idle and stalled connections do
    /// not hold the listener's places (maxConnections).
    std::chrono::milliseconds idle{10000};
    /// `--page-lan`: listen on every interface, and require the pairing
    /// token of peers other than loopback (io.md §12.8).
    bool lan = false;
    /// The pairing token, for a LAN listener.
    std::string token;
    /// Receives a LAN listener's pairing links, one per address other than
    /// loopback, each time it opens.
    std::function<void(const std::vector<std::string>& links)> announce;
};

/// What the bridge has counted (io.md §10).
struct pageCounts {
    std::uint64_t received = 0;  ///< Messages from pages, delivered
    std::uint64_t sent = 0;      ///< Messages to pages, queued for a connection
    std::uint64_t dropped = 0;   ///< Messages lost to a full queue
    std::uint64_t refused = 0;   ///< Requests answered with an error status
};

/// Serves pages and carries their OSC, on its own thread. The control
/// thread chooses the port, takes what pages sent, and hands it what they
/// should receive; both queues are bounded, and a full one drops and
/// counts (io.md §12.11).
class pageBridge final : public pageEndpoint {
public:
    /// Most connections at once, streams and sockets included; more are
    /// refused with 503.
    static constexpr std::size_t maxConnections = 16;
    /// Messages queued for one connection; more are dropped for it alone.
    static constexpr std::size_t connectionQueue = 256;
    /// Messages from pages waiting for the control thread.
    static constexpr std::size_t inboxSize = 1024;
    /// Messages for pages waiting for the bridge's thread.
    static constexpr std::size_t outboxSize = 1024;
    /// The address on which a page asks for the values it should show:
    /// the bridge answers that page alone with every value kept, then
    /// syncedAddress, and delivers nothing to the piece (ui.md §5.3).
    static constexpr std::string_view syncAddress = metadata::pageSyncAddress;
    /// The address that ends the answer to syncAddress.
    static constexpr std::string_view syncedAddress = metadata::pageSyncedAddress;

    explicit pageBridge(pageOptions options);
    ~pageBridge() override;

    pageBridge(const pageBridge&) = delete;
    pageBridge& operator=(const pageBridge&) = delete;
    pageBridge(pageBridge&&) = delete;
    pageBridge& operator=(pageBridge&&) = delete;

    /// Control thread: listens on 127.0.0.1 port @p port, the active
    /// plan's page port, closing the listener and its connections first
    /// when it is another; nothing closes them (io.md §12.2). Port 0 takes
    /// a free one, for tests. The values pages set are kept while the
    /// port stays the same, across a stop, and dropped when another port
    /// opens.
    void listen(std::optional<std::uint16_t> port) override;
    /// Serves @p page, the active plan's page drawn from its layout
    /// (dsl-ui.md §7.1), at `/` when the project has no `ui/index.html`;
    /// null serves none. A page unlike the one before asks the open pages
    /// to load it again (`page::reloadAddress`). Control thread.
    void serve(std::shared_ptr<const std::string> page);
    /// The port listened on; 0 when none.
    std::uint16_t port() const noexcept { return port_.load(); }

    /// Control thread: the messages pages sent since the last call, in
    /// order.
    std::vector<oscBytes> takeMessages() override;
    /// Control thread: queues @p osc for every connected page, and keeps it
    /// as its address's last message, which a page whose stream or socket
    /// opens later receives first, when its address is one follow() named.
    /// A message a page sends is likewise kept as its address's value and
    /// sent to the other pages, so every page shows what the piece was
    /// last given.
    void send(std::span<const std::uint8_t> osc) override;
    /// Control thread: the names the active plan gives the page port
    /// (engineHost::pageNames()): the addresses whose last message is kept,
    /// the messages kept to others, such as another piece's, dropped; and
    /// the clip banks pages may list and save to. Null names none.
    void follow(std::shared_ptr<const pagePlan> names);

    /// What the bridge has counted so far.
    pageCounts counts() const noexcept;

    /// Control thread: true once a page has saved a clip since the last
    /// call (canvas.md §5.3), for the clip banks to read it.
    bool takeClipsChanged() noexcept { return clipsChanged_.exchange(false); }

private:
    struct connection;
    // A message for pages: as JSON, and as OSC for binary sockets.
    struct outgoing {
        std::string json;
        oscBytes osc;
    };

    void run(const espresso::stop_token& stop);
    void accept();
    void readFrom(connection& c);
    void respond(connection& c, const httpMessage& request);
    void serveFile(connection& c, const std::string& path);
    void post(connection& c, const httpMessage& request);
    void clips(connection& c, const httpMessage& request);
    void upgrade(connection& c, const httpMessage& request);
    void replay(connection& c);
    // Messages from the page on @p c: a sync request is answered on c, and
    // the others kept, sent to the other pages, and delivered.
    void fromPage(connection& c, std::vector<oscBytes> messages);
    // Writes @p messages to @p c's output, in the form its page reads.
    static void write(connection& c, std::span<const std::shared_ptr<const outgoing>> messages);
    void frames(connection& c, std::string_view bytes);
    void deliver(std::vector<oscBytes> messages);
    void ping(connection& c, std::chrono::steady_clock::time_point now);
    void render(connection& c);
    void distribute();
    void wake() const noexcept;
    bool allowedHost(std::string_view host) const;
    bool ownPage() const;
    // Answers @p status with @p why, and counts the refusal.
    void refuse(connection& c, int status, std::string_view why);

    pageOptions options_;
    std::atomic<bool> clipsChanged_{false};
    std::vector<std::string> lanNames_;  // the names a LAN page reaches the machine by
    fileHandle wakeRead_;
    fileHandle wakeWrite_;
    std::atomic<std::uint16_t> port_{0};
    std::optional<std::uint16_t> wanted_;  // control thread: the port asked for
    std::optional<std::uint16_t> valuesOf_;  // control thread: the port values_ belongs to

    mutable std::mutex mutex_;
    std::optional<fileHandle> pendingListener_;  // a listener, or none, the bridge's thread has not taken yet
    std::vector<oscBytes> inbox_;
    std::vector<std::shared_ptr<const outgoing>> outbox_;  // messages for pages
    // The last message to each address plan_ names, for pages that connect later.
    std::map<std::string, std::shared_ptr<const outgoing>> retained_;
    // The last message pages sent to each address, for pages that connect
    // later: the values the piece's controls were last given.
    std::map<std::string, std::shared_ptr<const outgoing>> values_;
    std::shared_ptr<const pagePlan> plan_;                 // the active plan's names
    std::shared_ptr<const std::string> generated_;         // the active plan's page, if any
    std::shared_ptr<const std::string> shown_;             // the last page served, kept across a stop

    // The bridge's thread only.
    fileHandle listener_;
    std::map<int, std::unique_ptr<connection>> connections_;  // by descriptor
    // Connections that take messages, written by the bridge's thread each
    // round: with none, send() builds nothing.
    std::atomic<std::size_t> listening_{0};

    struct atomicCounts {
        std::atomic<std::uint64_t> received{0};
        std::atomic<std::uint64_t> sent{0};
        std::atomic<std::uint64_t> dropped{0};
        std::atomic<std::uint64_t> refused{0};
    } counts_;
    espresso::jthread thread_;  // last: stops and joins before the rest is destroyed
};

}  // namespace server
