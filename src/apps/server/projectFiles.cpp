#include "projectFiles.h"

#include <algorithm>
#include <bit>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <ios>
#include <iterator>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <espresso/protocol/messages.h>
#include <espresso/protocol/osc.h>
#include <espresso/protocol/resources.h>

namespace server {

namespace fs = std::filesystem;

std::optional<std::string> projectPath(std::string_view path) {
    const fs::path p = fs::path(path).lexically_normal();
    if (p.empty() || p.is_absolute() || p.has_root_name() || *p.begin() == ".." || *p.begin() == ".")
        return std::nullopt;
    return p.generic_string();
}

namespace {

// Whether `folder` stays inside `root` once the symbolic links of its existing part resolve: a save into a
// project does not follow a link out of it.
bool insideRoot(const fs::path& root, const fs::path& folder) {
    std::error_code error;
    const fs::path base = fs::canonical(root, error);
    const fs::path real = error ? fs::path() : fs::weakly_canonical(folder, error);
    return !error && std::ranges::mismatch(base, real).in1 == base.end();
}

}  // namespace

projectFiles::projectFiles(std::shared_ptr<protocol::resourceStore> resources, fs::path root)
    : resources_(std::move(resources)), root_(std::move(root)) {}

std::vector<std::string> projectFiles::list(std::string_view folder) const {
    std::vector<std::string> names;
    if (resources_) names = resources_->list(folder);
    if (!root_.empty()) {
        std::error_code error;
        for (fs::directory_iterator it(root_ / folder, error), end; !error && it != end;
             it.increment(error)) {
            if (it->is_regular_file(error)) names.push_back(it->path().filename().string());
        }
    }
    std::ranges::sort(names);
    const auto [first, last] = std::ranges::unique(names);
    names.erase(first, last);
    return names;
}

std::shared_ptr<const std::string> projectFiles::read(std::string_view path) const {
    if (resources_) {
        if (auto bytes = resources_->read(path)) return bytes;
    }
    if (root_.empty()) return nullptr;
    // A file under the root stays, after symbolic links resolve, in the
    // folder its path starts with: a link in ui/ to the root's other files
    // reads nothing (io.md §12.7).
    const fs::path relative(path);
    if (relative.empty()) return nullptr;
    const fs::path top = relative.has_parent_path() ? root_ / *relative.begin() : root_;
    std::error_code error;
    const fs::path folder = fs::canonical(top, error);
    const fs::path file = error ? fs::path() : fs::canonical(root_ / relative, error);
    if (error || !fs::is_regular_file(file, error) || std::ranges::mismatch(folder, file).in1 != folder.end())
        return nullptr;
    std::ifstream in(file, std::ios::binary);
    if (!in) return nullptr;
    auto bytes = std::make_shared<const std::string>(std::istreambuf_iterator<char>(in),
                                                     std::istreambuf_iterator<char>());
    if (in.bad()) return nullptr;
    return bytes;
}

std::optional<std::string> projectFiles::version(std::string_view path) const {
    if (resources_) {
        if (const auto hash = resources_->hashOf(path)) return "#" + protocol::hashText(*hash);
    }
    if (root_.empty()) return std::nullopt;
    std::error_code error;
    const fs::path file = root_ / path;
    if (!fs::is_regular_file(file, error)) return std::nullopt;
    const auto time = fs::last_write_time(file, error);
    const auto size = fs::file_size(file, error);
    if (error) return std::nullopt;
    // The count is 128 bits on some hosts; its low 64 change with the time.
    return std::to_string(static_cast<std::int64_t>(time.time_since_epoch().count())) + ":" +
           std::to_string(size);
}

std::optional<std::string> projectFiles::write(const std::string& path, std::string bytes) {
    if (!root_.empty()) {
        // Written whole or not at all: a part file, then a rename.
        const fs::path file = root_ / path;
        const fs::path part = file.string() + ".part";
        std::error_code error;
        if (!insideRoot(root_, file.parent_path()))
            return "will not write " + path + ": its folder is outside the project";
        fs::create_directories(file.parent_path(), error);
        if (error) return "cannot make " + fs::path(path).parent_path().string() + ": " + error.message();
        fs::remove(part, error);  // a link at the part's name is replaced, not followed
        {
            std::ofstream out(part, std::ios::binary | std::ios::trunc);
            out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
            if (!out.flush()) {
                fs::remove(part, error);
                return "cannot write " + path;
            }
        }
        fs::rename(part, file, error);
        if (error) {
            fs::remove(part, error);
            return "cannot write " + path + ": " + error.message();
        }
    }
    const auto hash = protocol::contentHash(bytes);
    if (resources_) {
        resources_->put(hash, std::move(bytes));
        resources_->map(path, hash);
    }
    const std::scoped_lock lock(mutex_);
    changes_.push_back({.address = std::string(protocol::address::fileSaved),
                        .args = {path, std::bit_cast<std::int64_t>(hash)}});
    return std::nullopt;
}

std::optional<std::string> projectFiles::remove(const std::string& path) {
    if (!root_.empty()) {
        std::error_code error;
        if (!insideRoot(root_, (root_ / path).parent_path()))
            return "will not remove " + path + ": its folder is outside the project";
        if (!fs::remove(root_ / path, error) && error)
            return "cannot remove " + path + ": " + error.message();
    }
    if (resources_) resources_->unmap(path);
    const std::scoped_lock lock(mutex_);
    changes_.push_back({.address = std::string(protocol::address::fileRemoved), .args = {path}});
    return std::nullopt;
}

std::vector<protocol::message> projectFiles::takeChanges() {
    const std::scoped_lock lock(mutex_);
    return std::exchange(changes_, {});
}

}  // namespace server
