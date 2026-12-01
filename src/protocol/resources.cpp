#include <algorithm>
#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <espresso/protocol/crc32.h>
#include <espresso/protocol/messages.h>
#include <espresso/protocol/osc.h>
#include <espresso/protocol/resources.h>

namespace protocol {

namespace {

constexpr std::uint64_t fnvBasis = 0xcbf29ce484222325;  // FNV-1a's offset basis
constexpr std::uint64_t fnvPrime = 0x100000001b3;       // FNV's 64-bit prime

}  // namespace

std::uint64_t contentHash(std::string_view bytes) noexcept {
    std::uint64_t hash = fnvBasis;
    for (const char c : bytes) {
        hash ^= static_cast<std::uint8_t>(c);
        hash *= fnvPrime;
    }
    return hash;
}

std::uint64_t contentHash(std::span<const std::uint8_t> bytes) noexcept {
    std::uint64_t hash = fnvBasis;
    for (const std::uint8_t b : bytes) {
        hash ^= b;
        hash *= fnvPrime;
    }
    return hash;
}

std::string hashText(std::uint64_t hash) {
    constexpr std::array<char, 16> digits{'0', '1', '2', '3', '4', '5', '6', '7',
                                          '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'};
    std::string text(16, '0');
    for (std::size_t i = 0; i < 16; ++i) text[15 - i] = digits[(hash >> (4U * i)) & 0xfU];
    return text;
}

std::vector<argument> resBeginArgs(std::string_view payload) {
    const auto count = (payload.size() + maxChunkBytes - 1) / maxChunkBytes;
    return {std::bit_cast<std::int64_t>(contentHash(payload)), static_cast<std::int64_t>(payload.size()),
            static_cast<std::int32_t>(count), std::bit_cast<std::int32_t>(crc32(payload))};
}

message resChunkMessage(std::uint64_t hash, std::int32_t index, std::string_view chunk) {
    return {.address = std::string(address::resChunk),
            .args = {std::bit_cast<std::int64_t>(hash), index, blob{{chunk.begin(), chunk.end()}}}};
}

resourceStore::resourceStore(std::size_t maxBytes) : maxBytes_(maxBytes) {}

bool resourceStore::has(std::uint64_t hash) const {
    const std::scoped_lock lock(mutex_);
    return resources_.contains(hash);
}

void resourceStore::put(std::uint64_t hash, std::string bytes) {
    const std::scoped_lock lock(mutex_);
    if (const auto it = resources_.find(hash); it != resources_.end()) {
        it->second.stored = nextStored_++;  // stored again: the newest
        return;
    }
    makeRoom(bytes.size());
    held_ += bytes.size();
    resources_[hash] = {.bytes = std::make_shared<const std::string>(std::move(bytes)),
                        .stored = nextStored_++};
}

bool resourceStore::map(const std::string& path, std::uint64_t hash) {
    const std::scoped_lock lock(mutex_);
    if (!resources_.contains(hash)) return false;
    paths_[path] = hash;
    return true;
}

void resourceStore::unmap(std::string_view path) {
    const std::scoped_lock lock(mutex_);
    if (const auto p = paths_.find(path); p != paths_.end()) paths_.erase(p);
}

std::shared_ptr<const std::string> resourceStore::get(std::uint64_t hash) const {
    const std::scoped_lock lock(mutex_);
    const auto r = resources_.find(hash);
    return r == resources_.end() ? nullptr : r->second.bytes;
}

std::shared_ptr<const std::string> resourceStore::read(std::string_view path) const {
    const std::scoped_lock lock(mutex_);
    const auto p = paths_.find(path);
    if (p == paths_.end()) return nullptr;
    const auto r = resources_.find(p->second);
    return r == resources_.end() ? nullptr : r->second.bytes;
}

std::optional<std::uint64_t> resourceStore::hashOf(std::string_view path) const {
    const std::scoped_lock lock(mutex_);
    const auto p = paths_.find(path);
    if (p == paths_.end()) return std::nullopt;
    return p->second;
}

std::vector<std::string> resourceStore::list(std::string_view folder) const {
    const std::scoped_lock lock(mutex_);
    const std::string prefix = std::string(folder) + '/';
    std::vector<std::string> out;
    for (auto it = paths_.lower_bound(prefix); it != paths_.end() && it->first.starts_with(prefix); ++it) {
        const std::string_view rest = std::string_view(it->first).substr(prefix.size());
        if (!rest.empty() && rest.find('/') == std::string_view::npos) out.emplace_back(rest);
    }
    return out;
}

void resourceStore::clearPaths() {
    const std::scoped_lock lock(mutex_);
    paths_.clear();
}

std::size_t resourceStore::bytes() const {
    const std::scoped_lock lock(mutex_);
    return held_;
}

void resourceStore::makeRoom(std::size_t needed) {
    // Drops the oldest resources no path names until @p needed fits; a store of named resources only grows
    // past maxBytes_, as a project's files must stay readable.
    while (held_ + needed > maxBytes_) {
        auto oldest = resources_.end();
        for (auto it = resources_.begin(); it != resources_.end(); ++it) {
            const bool named =
                std::ranges::any_of(paths_, [&](const auto& p) { return p.second == it->first; });
            if (!named && (oldest == resources_.end() || it->second.stored < oldest->second.stored))
                oldest = it;
        }
        if (oldest == resources_.end()) return;
        held_ -= oldest->second.bytes->size();
        resources_.erase(oldest);
    }
}

}  // namespace protocol
