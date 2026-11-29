// Resources: project files sent to the server, named by content hash (m10.md §3.2.5).

#include <catch2/catch_test_macros.hpp>

#include <bit>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include <espresso/protocol/irTransfer.h>
#include <espresso/protocol/messages.h>
#include <espresso/protocol/resources.h>

using namespace protocol;

TEST_CASE("a resource's hash is the 64-bit FNV-1a of its bytes", "[protocol][resources]") {
    // The published FNV-1a test values.
    CHECK(contentHash("") == 0xcbf29ce484222325);
    CHECK(contentHash("a") == 0xaf63dc4c8601ec8c);
    CHECK(contentHash("foobar") == 0x85944171f73967e8);
    CHECK(hashText(0xaf63dc4c8601ec8c) == "af63dc4c8601ec8c");
    CHECK(hashText(1) == "0000000000000001");
    const auto args = resBeginArgs(std::string(maxChunkBytes + 1, 'x'));
    REQUIRE(args.size() == 4);
    CHECK(std::get<std::int64_t>(args[0]) ==
          std::bit_cast<std::int64_t>(contentHash(std::string(maxChunkBytes + 1, 'x'))));
    CHECK(std::get<std::int32_t>(args[2]) == 2);  // two chunks
}

TEST_CASE("the store names resources by path, lists a folder, and forgets paths", "[protocol][resources]") {
    resourceStore store(1024);
    const std::string clip = "MThd clip";
    const auto hash = contentHash(clip);
    CHECK_FALSE(store.map("clips/bass/1.mid", hash));  // not held yet: nothing named
    CHECK(store.read("clips/bass/1.mid") == nullptr);
    store.put(hash, clip);
    CHECK(store.has(hash));
    CHECK(store.map("clips/bass/1.mid", hash));
    CHECK(store.map("clips/bass/2 walking.mid", hash));  // one resource, two names
    CHECK(store.map("clips/bass/old/3.mid", hash));
    REQUIRE(store.read("clips/bass/1.mid") != nullptr);
    CHECK(*store.read("clips/bass/1.mid") == clip);
    CHECK(store.hashOf("clips/bass/1.mid") == hash);
    CHECK(store.list("clips/bass") == std::vector<std::string>{"1.mid", "2 walking.mid"});  // not old/3.mid
    CHECK(store.list("clips/drums").empty());
    store.clearPaths();
    CHECK(store.read("clips/bass/1.mid") == nullptr);
    CHECK(store.has(hash));  // kept until space is needed
}

TEST_CASE("a full store drops the oldest resources no path names", "[protocol][resources]") {
    resourceStore store(10);
    const std::string a = "aaaa", b = "bbbb", c = "cccc";
    store.put(contentHash(a), a);
    store.put(contentHash(b), b);
    REQUIRE(store.map("b.wav", contentHash(b)));
    store.put(contentHash(c), c);  // 12 bytes > 10: a, unnamed and oldest, goes
    CHECK_FALSE(store.has(contentHash(a)));
    CHECK(store.has(contentHash(b)));
    CHECK(store.has(contentHash(c)));
    CHECK(store.bytes() == 8);
}

TEST_CASE("resources assemble within their own limits, larger than IR's", "[protocol][resources]") {
    chunkAssembler incoming(maxResourceBytes, maxPendingTransfers);
    const auto big = static_cast<std::int64_t>(maxIrBytes) + 1;  // more than an IR may be
    const auto chunks =
        static_cast<std::int32_t>((static_cast<std::size_t>(big) + maxChunkBytes - 1) / maxChunkBytes);
    CHECK(incoming.begin(42, big, chunks, 0));
    irAssembler ir;
    CHECK_FALSE(ir.begin(42, big, chunks, 0));
}
