// The clips of a project (canvas.md §5.3): the MIDI files of each bank's
// folder, clips/<bank>/, read into the engine's clip banks, listed for
// pages, and saved from pages' uploads. Has no JUCE dependency, so
// server_tests and offline renders use the same code as a live server.

#pragma once

#include <array>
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

/// The slot, from 0, of a file named @p name in a bank's folder: `3.mid`
/// or `3 name.mid` is slot 2, slots counting from 1 in file names (as on
/// the page); nothing for other names or slots past maxClipSlots.
std::optional<int> clipSlotOf(std::string_view name);

/// The files of bank @p bank's folder in @p files, by slot from 0, as
/// paths from the project's root: the first in name order of a slot's
/// names.
std::map<int, std::filesystem::path> clipFilesOf(const projectFiles& files, std::string_view bank);

/// The name a page shows for the clip file @p file: its name without the
/// slot and `.mid`.
std::string clipTitle(const std::filesystem::path& file);

/// Saves the MIDI file @p bytes as slot @p slot, from 0, of bank @p bank
/// in @p files, as `clips/<bank>/<slot + 1> <title>.mid`, in place of the
/// slot's files before, written whole or not at all. @p title is kept to
/// letters, digits, spaces, hyphens, and underscores, at most 64 of them.
/// The error, when the bank's name or the slot is not one, the bytes are
/// not a MIDI file readMidiFile reads, or the file cannot be written.
std::optional<std::string> saveClip(projectFiles& files, std::string_view bank, int slot,
                                    std::string_view title, std::span<const std::uint8_t> bytes);

/// True for a bank name: lowercase letters, digits, and hyphens.
bool isClipBankName(std::string_view bank);

/// Gives the engine's clip banks the files of their folders, reading only
/// those that changed. Control thread.
class clipFiles {
public:
    /// Reads banks' folders in @p files.
    explicit clipFiles(std::shared_ptr<const projectFiles> files) : files_(std::move(files)) {}
    /// Reads banks' folders under @p root.
    explicit clipFiles(std::filesystem::path root)
        : files_(std::make_shared<const projectFiles>(nullptr, std::move(root))) {}

    /// Gives each bank of @p banks the clips of its folder's files that
    /// changed since the last call, and empties the slots whose file is
    /// gone. Returns an error for each file that does not read, once until
    /// it changes, and reads it again each call; a file a bank cannot take
    /// yet (clipBank::offer) is read again next time.
    std::vector<std::string> sync(primitives::clipBanks& banks);
    /// True when a bank the last sync() could not give all its changes to
    /// can take changes again (clipBank::accepting()): the time to sync
    /// again. A bank whose node does not play never becomes one.
    bool retryDue(primitives::clipBanks& banks) const;

private:
    struct stamp {
        std::filesystem::path file;
        std::string version;  // projectFiles::version
        friend bool operator==(const stamp&, const stamp&) = default;
    };
    // A slot's file as last read, and whether it failed to read.
    struct slotState {
        std::optional<stamp> file;
        bool failed = false;
    };
    std::shared_ptr<const projectFiles> files_;
    std::map<std::string, std::array<slotState, primitives::maxClipSlots>> known_;
    std::vector<std::string> waiting_;  // banks the last sync could not give all their changes
};

}  // namespace server
