// Audio files for the server: decoding, resampling to the engine's rate,
// and a cache of decoded files (samples.md §4). Has no JUCE dependency, so
// server_tests and offline renders use the same code as a live server.

#pragma once

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <list>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <vector>

#include <espresso/primitives/buffer.h>
#include <espresso/primitives/io.h>
#include <espresso/protocol/resources.h>

namespace server {

/// Decodes the audio file at @p path, at its own sample rate: WAV and AIFF
/// (8-, 16-, 24-, and 32-bit integer, 32- and 64-bit float), FLAC, MP3, and
/// Ogg Vorbis, recognized by their contents. Returns nothing, with @p error
/// set, when the file cannot be read or decoded.
std::optional<primitives::decodedAudio> decodeAudioFile(const std::filesystem::path& path,
                                                        std::string& error);

/// The bytes of the file at @p path; nothing, with @p error set, when it
/// cannot be read.
std::optional<std::vector<std::uint8_t>> readFile(const std::filesystem::path& path, std::string& error);

/// Decodes audio file contents @p bytes, as decodeAudioFile does.
std::optional<primitives::decodedAudio> decodeAudio(std::span<const std::uint8_t> bytes, std::string& error);

/// Resamples @p channels, all of one length, in place from @p from to @p to
/// hertz, both positive, by Kaiser-windowed sinc interpolation: 32 zero
/// crossings either side of the center, cut off at half the lower rate
/// (samples.md §4.3). Each output sample's kernel taps are computed once
/// for every channel. The length becomes the input's times to / from,
/// rounded; at equal rates the channels are left as they are.
void resample(std::vector<std::vector<float>>& channels, double from, double to);

/// Decoded files, resampled, kept for reuse (samples.md §4.5): the 16 most
/// recently used, keyed by resolved path, modification time, size, and
/// sample rate, so an edited file decodes again. Safe to call from any
/// thread.
class sampleCache {
public:
    /// Most files kept.
    static constexpr std::size_t capacity = 16;

    /// The file at @p path, decoded and resampled to @p sampleRate, or at
    /// its own rate when @p sampleRate is 0; null, with @p error set, when
    /// it cannot be loaded.
    std::shared_ptr<const primitives::decodedAudio> load(const std::filesystem::path& path, double sampleRate,
                                                         std::string& error);

    /// @p bytes, a file's contents whose hash is @p hash, decoded and
    /// resampled as load() does; cached by the hash, so a file sent again
    /// unchanged is not decoded again.
    std::shared_ptr<const primitives::decodedAudio>
    loadBytes(std::uint64_t hash, std::span<const std::uint8_t> bytes, double sampleRate, std::string& error);

    /// The audio of @p hash at @p sampleRate when the cache holds it, or null.
    std::shared_ptr<const primitives::decodedAudio> cached(std::uint64_t hash, double sampleRate);

    /// Files decoded so far, counting each miss: for tests.
    std::size_t decodes() const;

private:
    struct key {
        std::uint64_t hash = 0;  // of the file's bytes: a file changed is a new key
        double sampleRate = 0.0;
        friend bool operator==(const key&, const key&) = default;
    };
    struct entry {
        key k;
        std::shared_ptr<const primitives::decodedAudio> audio;
    };

    mutable std::mutex mutex_;
    std::list<entry> recent_;  // most recently used first
    std::size_t decodes_ = 0;
};

/// A loader for the engine that resolves relative paths against @p root,
/// the project root (samples.md §4.2), through @p cache: offline renders.
primitives::sampleLoader sampleLoaderFor(std::filesystem::path root, std::shared_ptr<sampleCache> cache);

/// A loader for the live server that reads the files the client sent, by
/// their paths in the project (m10.md §3.2.5), through @p cache; a path the
/// client did not send is read under @p root when it is not empty.
primitives::sampleLoader sampleLoaderFrom(std::shared_ptr<const protocol::resourceStore> resources,
                                          std::filesystem::path root, std::shared_ptr<sampleCache> cache);

/// One save of a buffer to a file (samples.md §18): the node that saved
/// it, the buffer's ID, the file, and why it failed; no error when it was
/// written.
struct saveOutcome {
    std::string node;
    std::string bufferId;
    std::string file;
    std::string error;

    /// The failure, as `node N: cannot save buffer B to F: error`.
    std::string message() const {
        return "node " + node + ": cannot save buffer " + bufferId + " to " + file + ": " + error;
    }
};

/// Control thread: writes each complete snapshot of @p hub's save ports to
/// its file under @p root, the project root, as 32-bit float WAV, making
/// the directories on its path. A file that is absolute or leaves the root
/// is not written.
std::vector<saveOutcome> writeSaves(primitives::ioHub& hub, const std::filesystem::path& root);

}  // namespace server
