// The examples the GUI editor's Look Up shows (src/apps/editor/web/examples.json,
// m10.md step 11): one for every form and builtin, and each one compiles. An
// example is a piece's body; `"file": true` marks a whole file, given a
// piece when it has none, and `"project": true` a project file. A name the
// reference introduces only in prose also has a `signature` and a `meaning`.

#include <catch2/catch_test_macros.hpp>

#include <filesystem>
#include <map>
#include <regex>
#include <set>
#include <string>

#include <nlohmann/json.hpp>

#include <espresso/interpreter/compiler.h>
#include <espresso/interpreter/project.h>

#include "support/compile.h"
#include "support/files.h"

namespace {

namespace fs = std::filesystem;

// The GUI editor's web files.
fs::path web() { return fs::path(ESPRESSO_SOURCE_DIR) / "src" / "apps" / "editor" / "web"; }

// The names of the special and object forms the editor highlights (lisp.js).
std::set<std::string> formNames() {
    const std::string lisp = support::readText(web() / "lisp.js");
    static const std::regex sets(R"(const (?:specialForms|objectForms) = new Set\(\[([^\]]*)\]\))");
    static const std::regex name(R"re("([^"]+)")re");
    std::set<std::string> out;
    for (auto s = std::sregex_iterator(lisp.begin(), lisp.end(), sets); s != std::sregex_iterator(); ++s) {
        const std::string list = (*s)[1].str();
        for (auto n = std::sregex_iterator(list.begin(), list.end(), name); n != std::sregex_iterator(); ++n)
            out.insert((*n)[1].str());
    }
    return out;
}

}  // namespace

TEST_CASE("every form and builtin has an example in the editor, and every example compiles (m10.md 11.6)",
          "[client][examples]") {
    const auto examples = nlohmann::json::parse(support::readText(web() / "examples.json"));
    std::set<std::string> names = formNames();
    REQUIRE(names.size() >= 20);
    for (const auto& b : interpreter::builtinNames()) names.insert(b);
    names.insert("pipe");  // a form the evaluator reads, named in neither list
    for (const auto& n : names) {
        INFO(n);
        CHECK(examples.contains(n));
    }
    for (const auto& [name, entry] : examples.items()) {
        DYNAMIC_SECTION(name) {
            const std::string example = entry.at("example").get<std::string>();
            std::string project = "(project :page-port 8000)";
            std::string file;
            if (entry.value("project", false)) {
                project = example;
                file = "(defpiece main () nil)\n";
            } else if (entry.value("file", false)) {
                file = example + "\n";
                if (file.find("(defpiece") == std::string::npos) file += "\n(defpiece main () nil)\n";
            } else {
                file = "(defpiece main ()\n" + example + ")\n";
            }
            const auto result = interpreter::compileProject(
                file, "main.lisp", {}, project,
                support::mapLoader(std::map<std::string, std::string>{{"main.lisp", file}}));
            INFO(file);
            INFO(result.piece.text());
            CHECK(result.piece.ok());
        }
    }
}
