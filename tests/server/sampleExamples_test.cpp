// The M5 examples play as described (samples.md §16): each piece runs on
// an engine whose sample loader reads the example's own samples/ folder.

#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <map>
#include <numbers>
#include <string>
#include <vector>

#include <espresso/primitives/io.h>
#include <espresso/protocol/osc.h>

#include "pageMessages.h"
#include "support/bits.h"
#include "support/examples.h"
#include "support/graph.h"

using Catch::Approx;
using support::pitch;
using support::rms;

namespace {

constexpr int rate = 48000;
constexpr std::size_t second = rate;

// Plays examples/NAME/NAME.lisp with its samples.
using piece = support::examplePiece;

// The fraction of the energy of @p n samples from @p from that lies above
// @p cutoff hertz, by a direct DFT.
double energyAbove(const std::vector<float>& x, std::size_t from, std::size_t n, double cutoff) {
    double above = 0.0;
    double total = 0.0;
    for (std::size_t k = 1; k < n / 2; ++k) {
        double re = 0.0;
        double im = 0.0;
        for (std::size_t t = 0; t < n; ++t) {
            const double w = 2.0 * std::numbers::pi * static_cast<double>(k * t) / static_cast<double>(n);
            re += x[from + t] * std::cos(w);
            im -= x[from + t] * std::sin(w);
        }
        const double e = (re * re) + (im * im);
        total += e;
        if (static_cast<double>(k) * rate / static_cast<double>(n) > cutoff) above += e;
    }
    return above / total;
}

}  // namespace

TEST_CASE("spectral-audioscape renders the same for one seed and keeps sounding (samples.md 16.1)") {
    piece first("spectral-audioscape");
    piece again("spectral-audioscape");
    first.run(12 * second);
    again.run(12 * second);
    CHECK(support::bitDifference(again.out(0), first.out(0)) == "");
    CHECK(first.out(0) != first.out(1));  // the reverb's two sides
    CHECK(std::ranges::all_of(first.out(0), [](float v) { return std::isfinite(v); }));
    // The arpeggio sounds from the start, and the spectral delay's echoes,
    // from 1.87 s to 4.75 s behind it, join it: the level holds throughout.
    CHECK(rms(first.out(0), second / 10, second) > 0.005);
    for (std::size_t s = 3; s < 12; s += 2) {
        INFO(s << " s");
        CHECK(rms(first.out(0), s * second, (s + 1) * second) > 0.005);
    }
}

TEST_CASE("spectral-audioscape's footswitch freezes again after the coin released it, and the page shows "
          "the state (lessons.md)") {
    piece p("spectral-audioscape");
    p.run(256);  // the plan is active: page messages reach it
    // What the page shows: the last value each page address was sent.
    std::map<std::string, float> shown;
    const auto update = [&] {
        p.io().drainOscOut([&](std::uint16_t port, const primitives::oscPacket& packet) {
            if (port != 8000) return;
            const auto m = protocol::decode(server::bytesOf(packet.used()));
            if (m && m->float32(0)) shown[m->address] = *m->float32(0);
        });
    };
    const auto press = [&](float to) {
        p.page({.address = "/freeze/hold", .args = {to}});
        p.run(second / 4);
        update();
    };
    // The coin always turns the freeze over at its next toss, 16 beats on (8 s at 120 BPM).
    p.page({.address = "/freeze/chance", .args = {1.0f}});
    p.run(second / 4);
    update();
    // Off, then on: the user's presses set the state, whatever the coin's first toss did.
    press(0.0f);
    CHECK(shown["/freeze/frozen"] == 0.0f);
    press(1.0f);
    CHECK(shown["/freeze/frozen"] == 1.0f);
    // The coin turns it over: released, the LED dark, and the page's switch shows it off.
    p.run(8 * second);
    update();
    CHECK(shown["/freeze/frozen"] == 0.0f);
    CHECK(shown["/freeze/hold"] == 0.0f);
    // The user, seeing the switch off, turns it on again: it holds again.
    press(1.0f);
    CHECK(shown["/freeze/frozen"] == 1.0f);
    CHECK(shown["/freeze/hold"] == 1.0f);
    // The next toss releases it, and the user can still turn it off and on after.
    p.run(8 * second);
    update();
    CHECK(shown["/freeze/frozen"] == 0.0f);
    press(1.0f);
    CHECK(shown["/freeze/frozen"] == 1.0f);
    press(0.0f);
    CHECK(shown["/freeze/frozen"] == 0.0f);
}

TEST_CASE("spectral-audioscape's coin waits out its warm-up before it freezes, and sounds throughout") {
    piece p("spectral-audioscape");
    p.run(256);
    std::map<std::string, float> shown;
    const auto update = [&] {
        p.io().drainOscOut([&](std::uint16_t port, const primitives::oscPacket& packet) {
            if (port != 8000) return;
            const auto m = protocol::decode(server::bytesOf(packet.used()));
            if (m && m->float32(0)) shown[m->address] = *m->float32(0);
        });
    };
    // A coin that always comes up heads: no freeze through the 16-beat warm-up (8 s at 120 BPM).
    p.page({.address = "/freeze/chance", .args = {1.0f}});
    p.run(7 * second);
    update();
    CHECK(shown["/freeze/frozen"] == 0.0f);
    // The toss at 16 beats is the first that counts: it freezes.
    p.run(2 * second);
    update();
    CHECK(shown["/freeze/frozen"] == 1.0f);
}

TEST_CASE("sampler-keys plays its recording an octave up at twice the pitch") {
    const auto played = [](std::uint8_t note) {
        piece p("sampler-keys");
        p.run(256);  // the plan's MIDI input opens when it becomes active
        p.midi(0x90, note, 100);
        p.run(second / 2);
        return pitch(p.out(0), second / 10, second / 2);
    };
    const double c4 = played(60);
    CHECK(c4 == Approx(261.63).epsilon(0.02));
    CHECK(played(72) == Approx(2.0 * c4).epsilon(0.02));
}

TEST_CASE("freeze-pedal keeps playing what it heard while the pedal is down") {
    // A tone for half a second, then silence.
    const auto heard = [](bool pedal) {
        piece p("freeze-pedal");
        const auto in = support::sine(440.0, 0.5, 0.3);
        p.run(2 * second / 5, in);  // the plan is active: the pedal reaches it
        if (pedal) p.midi(0xB0, 64, 127);
        p.run(2 * second - (2 * second / 5), in);
        return rms(p.out(0), 3 * second / 2, 2 * second);
    };
    CHECK(heard(false) < 1e-3);
    CHECK(heard(true) > 0.02);
}

TEST_CASE("freeze-pedal's footswitch, on its page, freezes it as the sustain pedal does (io.md 12.3)") {
    const auto heard = [](bool stomp) {
        piece p("freeze-pedal");
        const auto in = support::sine(440.0, 0.5, 0.3);
        p.run(2 * second / 5, in);
        if (stomp) p.page({.address = "/freeze/hold", .args = {1.0f}});
        p.run(2 * second - (2 * second / 5), in);
        return rms(p.out(0), 3 * second / 2, 2 * second);
    };
    CHECK(heard(false) < 1e-3);
    CHECK(heard(true) > 0.02);
}

TEST_CASE(
    "freeze-pedal's footswitch releases a freeze the sustain pedal holds, and shows the pedal's changes "
    "(lessons.md)") {
    piece p("freeze-pedal");
    const auto in = support::sine(440.0, 0.5, 0.3);
    std::map<std::string, float> shown;  // the last value each page address was sent
    const auto update = [&] {
        p.io().drainOscOut([&](std::uint16_t port, const primitives::oscPacket& packet) {
            if (port != 8000) return;
            const auto m = protocol::decode(server::bytesOf(packet.used()));
            if (m && m->float32(0)) shown[m->address] = *m->float32(0);
        });
    };
    p.run(2 * second / 5, in);
    // The sustain pedal goes down: frozen, the LED lit, and the footswitch shown on.
    p.midi(0xB0, 64, 127);
    p.run(second / 10, in);
    update();
    CHECK(shown["/freeze/frozen"] == 1.0f);
    CHECK(shown["/freeze/hold"] == 1.0f);
    // The footswitch, pressed off while the pedal stays down, releases it: the delay hears the
    // silence after the tone again, so it falls quiet.
    p.page({.address = "/freeze/hold", .args = {0.0f}});
    p.run(2 * second - p.clock(), in);
    update();
    CHECK(shown["/freeze/frozen"] == 0.0f);
    CHECK(rms(p.out(0), 3 * second / 2, 2 * second) < 1e-3);
    // Pressed on again, it freezes; the pedal coming up releases it.
    p.page({.address = "/freeze/hold", .args = {1.0f}});
    p.run(second / 10);
    update();
    CHECK(shown["/freeze/frozen"] == 1.0f);
    p.midi(0xB0, 64, 0);
    p.run(second / 10);
    update();
    CHECK(shown["/freeze/frozen"] == 0.0f);
    CHECK(shown["/freeze/hold"] == 0.0f);
}

TEST_CASE("wavetable's Pitch knob, on its page, moves its chord an octave (io.md 12.3)") {
    piece p("wavetable");
    p.run(second);
    const double before = pitch(p.out(0), second / 2, second);
    p.page({.address = "/oscillators/pitch", .args = {220.0f}});  // from 110 Hz
    p.run(second);
    CHECK(pitch(p.out(0), 3 * second / 2, 2 * second) == Approx(2 * before).epsilon(0.05));
}

TEST_CASE("grain-cloud sounds across the stereo field") {
    piece p("grain-cloud");
    p.run(4 * second);
    CHECK(rms(p.out(0), second, 4 * second) > 0.01);
    double apart = 0.0;
    for (std::size_t t = second; t < 4 * second; ++t) apart += std::abs(p.out(0)[t] - p.out(1)[t]);
    CHECK(apart / static_cast<double>(3 * second) > 0.002);
}

TEST_CASE("wavetable moves from the sine table to the square and back") {
    // The position's triangle LFO at 0.1 Hz starts at the sine table and
    // reaches the square at 5 s. The chord sounds at 110 to 220 Hz: near
    // the sine tables almost nothing lies above 1 kHz; at the square, much.
    piece p("wavetable");
    p.run(6 * second);
    CHECK(rms(p.out(0), second / 10, second / 2) > 0.02);
    CHECK(energyAbove(p.out(0), second / 10, 4096, 1000.0) < 0.01);
    CHECK(energyAbove(p.out(0), 5 * second - 2048, 4096, 1000.0) > 0.03);
}

TEST_CASE(
    "autoband plays its starter clips, and a clip chosen starts on the next four-bar line (canvas.md 8)") {
    // At 112 BPM, four bars of four are 60 / 112 × 16 = 8.57 s.
    constexpr std::size_t line = second * 60 * 16 / 112;
    piece first("autoband");
    piece chosen("autoband");
    first.run(second);
    chosen.run(second);
    // The lead's first clip, chosen a second in.
    chosen.page({.address = "/lead", .args = {0.0f}});
    // To half a second past the line, all the checks below read.
    first.run(line - second / 2);
    chosen.run(line - second / 2);
    CHECK(std::ranges::all_of(first.out(0), [](float v) { return std::isfinite(v); }));
    for (std::size_t s = 0; s < 8; s += 2) {
        INFO(s << " s");
        CHECK(rms(first.out(0), s * second, (s + 1) * second) > 0.02);
    }
    // The bass, the pad, and the drums play the same until the line; the
    // lead joins there.
    CHECK(support::bitDifference(
              std::vector<float>(chosen.out(0).begin(), chosen.out(0).begin() + line - 512),
              std::vector<float>(first.out(0).begin(), first.out(0).begin() + line - 512)) == "");
    CHECK(rms(chosen.out(0), line, line + second / 2) != rms(first.out(0), line, line + second / 2));
}
