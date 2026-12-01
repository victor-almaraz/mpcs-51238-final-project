/// @file
/// Project files sent to the server as resources: bytes named by a content
/// hash, and the map from a project's paths to them (m10.md §3.2.5).

#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include <espresso/protocol/osc.h>

namespace protocol {

/// The 64-bit FNV-1a hash of @p bytes, which names a resource.
std::uint64_t contentHash(std::string_view bytes) noexcept;

/// The same hash of @p bytes, as a file's bytes are read.
std::uint64_t contentHash(std::span<const std::uint8_t> bytes) noexcept;

/// @p hash as 16 lowercase hexadecimal digits, for messages people read.
std::string hashText(std::uint64_t hash);

/// The arguments of `/res.begin` after the request ID, announcing
/// @p payload: its hash, total bytes, chunk count, and CRC-32.
std::vector<argument> resBeginArgs(std::string_view payload);

/// The `/res.chunk` message carrying @p chunk as chunk @p index of the
/// resource @p hash.
message resChunkMessage(std::uint64_t hash, std::int32_t index, std::string_view chunk);

/// The resources a server holds, by hash, and the paths of the project
/// that name them. Shared by the network thread, which stores and maps,
/// and the threads that read: the plan builder (samples, clip banks) and
/// the page bridge (a page's files). Holds at most `maxBytes`: storing more
/// drops the resources that no path names, oldest first.
class resourceStore {
public:
    /// A store of at most @p maxBytes.
    explicit resourceStore(std::size_t maxBytes);

    /// Whether the store holds the resource @p hash.
    bool has(std::uint64_t hash) const;

    /// Stores @p bytes, whose hash the caller has checked, as @p hash.
    void put(std::uint64_t hash, std::string bytes);

    /// Names the resource @p hash by @p path, a path relative to the
    /// project's root with `/` separators. Returns false, and names
    /// nothing, when the store does not hold the hash.
    bool map(const std::string& path, std::uint64_t hash);

    /// Forgets @p path's name, if it has one.
    void unmap(std::string_view path);

    /// The bytes of the resource @p hash, or none.
    std::shared_ptr<const std::string> get(std::uint64_t hash) const;

    /// The bytes @p path names, or none when no path names them.
    std::shared_ptr<const std::string> read(std::string_view path) const;

    /// The hash @p path names, or none.
    std::optional<std::uint64_t> hashOf(std::string_view path) const;

    /// The paths under @p folder (`clips/bass`), in order, without the
    /// folder: `1.mid`, `2 walking.mid`. Paths in folders below it are left
    /// out.
    std::vector<std::string> list(std::string_view folder) const;

    /// Forgets every path, as a new project does; the resources stay until
    /// space is needed.
    void clearPaths();

    /// Bytes held.
    std::size_t bytes() const;

private:
    void makeRoom(std::size_t needed);  // with mutex_ held

    struct resource {
        std::shared_ptr<const std::string> bytes;
        std::uint64_t stored = 0;  // order of put(), oldest first
    };
    std::size_t maxBytes_;
    mutable std::mutex mutex_;
    std::map<std::uint64_t, resource> resources_;
    std::map<std::string, std::uint64_t, std::less<>> paths_;
    std::size_t held_ = 0;
    std::uint64_t nextStored_ = 0;
};

}  // namespace protocol
