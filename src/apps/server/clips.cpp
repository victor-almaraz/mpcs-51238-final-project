#include "clips.h"

#include <algorithm>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <espresso/primitives/clip.h>

#include "projectFiles.h"

namespace server {

namespace fs = std::filesystem;

namespace {

constexpr std::string_view clipsFolder = "clips";
constexpr std::string_view extension = ".mid";

bool isDigit(char c) { return c >= '0' && c <= '9'; }

// The digits that start @p name, and where they end.
std::pair<std::string_view, std::size_t> leadingDigits(std::string_view name) {
    std::size_t n = 0;
    while (n < name.size() && isDigit(name[n])) ++n;
    return {name.substr(0, n), n};
}

}  // namespace

bool isClipBankName(std::string_view bank) {
    return !bank.empty() &&
           std::ranges::all_of(bank, [](char c) { return (c >= 'a' && c <= 'z') || isDigit(c) || c == '-'; });
}

std::optional<int> clipSlotOf(std::string_view name) {
    if (name.size() <= extension.size() || !name.ends_with(extension)) return std::nullopt;
    const auto stem = name.substr(0, name.size() - extension.size());
    const auto [digits, end] = leadingDigits(stem);
    if (digits.empty() || digits.size() > 2) return std::nullopt;
    // The digits stand alone or before a separator.
    if (end < stem.size() && stem[end] != ' ' && stem[end] != '-' && stem[end] != '_') return std::nullopt;
    const int slot = std::stoi(std::string(digits));
    if (slot < 1 || slot > primitives::maxClipSlots) return std::nullopt;
    return slot - 1;
}

std::map<int, fs::path> clipFilesOf(const projectFiles& files, std::string_view bank) {
    std::map<int, fs::path> out;
    if (!isClipBankName(bank)) return out;
    const fs::path folder = fs::path(clipsFolder) / bank;
    for (const auto& name : files.list(folder.generic_string())) {
        if (const auto slot = clipSlotOf(name)) out.try_emplace(*slot, folder / name);
    }
    return out;
}

std::string clipTitle(const fs::path& file) {
    const std::string stem = file.stem().string();
    auto [digits, end] = leadingDigits(stem);
    while (end < stem.size() && (stem[end] == ' ' || stem[end] == '-' || stem[end] == '_')) ++end;
    return stem.substr(end);
}

namespace {

// ASCII letters compared without case, as file systems that ignore case compare names.
bool sameIgnoringCase(std::string_view a, std::string_view b) {
    return std::ranges::equal(a, b, [](char x, char y) {
        return std::tolower(static_cast<unsigned char>(x)) == std::tolower(static_cast<unsigned char>(y));
    });
}

}  // namespace

std::optional<std::string> saveClip(projectFiles& files, std::string_view bank, int slot,
                                    std::string_view title, std::span<const std::uint8_t> bytes) {
    if (!isClipBankName(bank)) return "a clip bank's name is lowercase letters, digits, and hyphens";
    if (slot < 0 || slot >= primitives::maxClipSlots)
        return "a slot is 1 to " + std::to_string(primitives::maxClipSlots);
    std::string error;
    if (!primitives::readMidiFile(bytes, error)) return "not a MIDI file the server reads: " + error;
    // A title from a file name drops its extension.
    for (const std::string_view ext : {".mid", ".midi", ".MID", ".MIDI"}) {
        if (title.ends_with(ext)) title.remove_suffix(ext.size());
    }
    std::string kept;
    for (const char c : title) {
        if (kept.size() == 64) break;
        if (std::isalnum(static_cast<unsigned char>(c)) != 0 || c == ' ' || c == '-' || c == '_') kept += c;
    }
    const fs::path folder = fs::path(clipsFolder) / bank;
    const std::string name =
        std::to_string(slot + 1) + (kept.empty() ? "" : " " + kept) + std::string(extension);
    const std::string file = (folder / name).generic_string();
    std::vector<std::string> before;
    for (const auto& other : files.list(folder.generic_string())) {
        if (clipSlotOf(other) == slot && other != name) before.push_back((folder / other).generic_string());
    }
    // A name that differs only in case goes first, as a file system that
    // ignores case would keep its spelling; the others go after the new
    // file is in place, so the slot is otherwise never without a file.
    const auto respelled = [&](const std::string& path) {
        return sameIgnoringCase(fs::path(path).filename().string(), name);
    };
    for (const auto& path : before) {
        if (!respelled(path)) continue;
        if (auto e = files.remove(path)) return e;
    }
    if (auto e = files.write(file, std::string(bytes.begin(), bytes.end()))) return e;
    for (const auto& path : before) {
        if (respelled(path)) continue;
        if (auto e = files.remove(path)) return e;
    }
    return std::nullopt;
}

std::vector<std::string> clipFiles::sync(primitives::clipBanks& banks) {
    std::vector<std::string> errors;
    waiting_.clear();
    for (const auto& name : banks.names()) {
        auto& known = known_[name];
        const auto bank = banks.bank(name);
        // A bank whose node has not taken its changes back (one that does
        // not play) takes none: its files wait, unread, until it can.
        if (!bank->accepting()) {
            waiting_.push_back(name);
            continue;
        }
        const auto files = clipFilesOf(*files_, name);
        for (int slot = 0; slot < primitives::maxClipSlots; ++slot) {
            auto& [was, failed] = known[static_cast<std::size_t>(slot)];
            const auto found = files.find(slot);
            std::optional<stamp> now;
            if (found != files.end()) {
                if (auto version = files_->version(found->second.generic_string()))
                    now = stamp{.file = found->second, .version = std::move(*version)};
            }
            // A file that did not read is read again each time, as a change
            // of its permissions leaves its stamp as it was.
            if (now == was && !failed) continue;
            std::unique_ptr<const primitives::clip> c;
            if (now) {
                std::string error = "cannot read it";
                const auto bytes = files_->read(now->file.generic_string());
                // Copied as the reader takes bytes; clips are small.
                const std::vector<std::uint8_t> copy =
                    bytes ? std::vector<std::uint8_t>(bytes->begin(), bytes->end())
                          : std::vector<std::uint8_t>{};
                auto read = bytes ? primitives::readMidiFile(copy, error) : std::nullopt;
                if (!read) {
                    // Reported once, until the file changes.
                    if (!failed || now != was) errors.push_back(now->file.generic_string() + ": " + error);
                    was = now;
                    failed = true;
                    continue;
                }
                c = std::make_unique<const primitives::clip>(std::move(*read));
            }
            if (bank->offer(slot, std::move(c))) {
                was = now;
                failed = false;
            } else {
                waiting_.push_back(name);
                break;
            }
        }
    }
    return errors;
}

bool clipFiles::retryDue(primitives::clipBanks& banks) const {
    return std::ranges::any_of(waiting_,
                               [&](const std::string& name) { return banks.bank(name)->accepting(); });
}

}  // namespace server
