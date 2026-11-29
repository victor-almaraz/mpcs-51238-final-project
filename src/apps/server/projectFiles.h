// A project's files as the server reads and writes them (m10.md §3.2.5):
// the resources the editor sent, named by their paths, and, where the
// server has a root, the files under it. Writes go to the resources and
// are reported to the editor, which writes them under the project.
// Shared by the control thread and the page bridge.

#pragma once

#include <filesystem>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <espresso/protocol/osc.h>
#include <espresso/protocol/resources.h>

namespace server {

class projectFiles {
public:
    /// Reads the resources @p resources (none: only files) and, when
    /// @p root is not empty, the files under it.
    projectFiles(std::shared_ptr<protocol::resourceStore> resources, std::filesystem::path root);

    /// The names of the files directly in @p folder (`clips/bass`), in
    /// order: those the resources name, and those under the root.
    std::vector<std::string> list(std::string_view folder) const;

    /// The bytes of @p path, relative to the project's root with `/`
    /// separators, or none.
    std::shared_ptr<const std::string> read(std::string_view path) const;

    /// What identifies @p path's bytes as they are now, or none when it is
    /// not a file: its hash, or a file's time and size.
    std::optional<std::string> version(std::string_view path) const;

    /// Saves @p bytes as @p path: in the resources, under the root when
    /// there is one, and reported to the editor. Returns an error, or none.
    std::optional<std::string> write(const std::string& path, std::string bytes);

    /// Removes @p path, as write() saves it. Returns an error, or none.
    std::optional<std::string> remove(const std::string& path);

    /// The `/file.saved` and `/file.removed` notifications since the last
    /// call.
    std::vector<protocol::message> takeChanges();

    /// The root, or an empty path.
    const std::filesystem::path& root() const noexcept { return root_; }

private:
    std::shared_ptr<protocol::resourceStore> resources_;
    std::filesystem::path root_;
    std::mutex mutex_;
    std::vector<protocol::message> changes_;
};

/// A path relative to the project's root, `/`-separated and normal, or
/// none when @p path is empty, absolute, or leaves the root.
std::optional<std::string> projectPath(std::string_view path);

}  // namespace server
