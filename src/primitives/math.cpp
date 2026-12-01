// Math, routing, conversion, and mapper operations (primitives.md §7.6,
// §7.9). Each works on audio pipes sample by sample and on control pipes
// value by value, matching its output.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <span>
#include <string_view>
#include <utility>
#include <vector>

#include <espresso/primitives/primitive.h>
#include <espresso/primitives/realtime.h>

#include "node.h"

namespace primitives {

namespace {

// --- Element-wise operations ---------------------------------------------

// The operation's parameters, in the order its spec names them.
using opParams = std::array<float, 4>;
// Parameter names; empty names are unused.
using opNames = std::array<std::string_view, 4>;

// Each operation is a stateless type: elementwise<Op> calls Op::apply
// directly, so the per-sample loop has no indirect call.
struct gainOp {
    static constexpr opNames params{"amount"};
    static float apply(float x, const opParams& p, double) noexcept { return x * p[0]; }
};
struct clipOp {
    static constexpr opNames params{"low", "high"};
    static float apply(float x, const opParams& p, double) noexcept {
        return std::clamp(x, std::min(p[0], p[1]), std::max(p[0], p[1]));
    }
};
struct dbToAmpOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::pow(10.0f, x / 20.0f); }
};
// The input (0 when unbound) plus the constant `beats`, at @p tempo BPM.
struct beatsToSecondsOp {
    static constexpr opNames params{"beats"};
    static float apply(float x, const opParams& p, double tempo) noexcept {
        return static_cast<float>((x + p[0]) * 60.0 / tempo);
    }
};
struct negOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return -x; }
};
struct absOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::abs(x); }
};
struct expOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::exp(x); }
};
struct logOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return x > 0.0f ? std::log(x) : -1e30f; }
};
struct sinOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::sin(x); }
};
struct cosOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::cos(x); }
};
struct tanhOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::tanh(x); }
};
struct floorOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::floor(x); }
};
struct roundOp {
    static constexpr opNames params{};
    static float apply(float x, const opParams&, double) noexcept { return std::round(x); }
};
struct subtractOp {
    static constexpr opNames params{"b"};
    static float apply(float x, const opParams& p, double) noexcept { return x - p[0]; }
};
struct divideOp {
    static constexpr opNames params{"b"};
    static float apply(float x, const opParams& p, double) noexcept { return p[0] == 0.0f ? 0.0f : x / p[0]; }
};
struct powOp {
    static constexpr opNames params{"b"};
    static float apply(float x, const opParams& p, double) noexcept { return std::pow(x, p[0]); }
};
struct minOp {
    static constexpr opNames params{"b"};
    static float apply(float x, const opParams& p, double) noexcept { return std::min(x, p[0]); }
};
struct maxOp {
    static constexpr opNames params{"b"};
    static float apply(float x, const opParams& p, double) noexcept { return std::max(x, p[0]); }
};
struct quantizeOp {
    static constexpr opNames params{"step"};
    static float apply(float x, const opParams& p, double) noexcept {
        return p[0] > 0.0f ? std::round(x / p[0]) * p[0] : x;
    }
};
struct scaleOp {
    static constexpr opNames params{"in-low", "in-high", "out-low", "out-high"};
    static float apply(float x, const opParams& p, double) noexcept {
        const float span = p[1] - p[0];
        const float t = span == 0.0f ? 0.0f : (x - p[0]) / span;
        return p[2] + t * (p[3] - p[2]);
    }
};
struct scaleExpOp {
    static constexpr opNames params{"in-low", "in-high", "out-low", "out-high"};
    static float apply(float x, const opParams& p, double) noexcept {
        const float span = p[1] - p[0];
        const float t = span == 0.0f ? 0.0f : (x - p[0]) / span;
        // Output bounds of the same sign (§7.9.1); otherwise linear.
        if (p[2] == 0.0f || p[3] == 0.0f || (p[2] < 0.0f) != (p[3] < 0.0f)) return p[2] + t * (p[3] - p[2]);
        return p[2] * std::pow(p[3] / p[2], t);
    }
};

// Parameters an operation names. A loop, not std::ranges::find: GCC 12 (Ubuntu 22.04, the AppImage's
// build) does not take find over string_views as a constant expression.
constexpr std::size_t paramCount(const opNames& names) noexcept {
    std::size_t n = 0;
    while (n < names.size() && !names[n].empty()) ++n;
    return n;
}

template <typename Op>
class elementwise final : public nodeBase {
public:
    static constexpr std::size_t count = paramCount(Op::params);

    explicit elementwise(nodeContext& c)
        : nodeBase(c), in_(c.signalIn("in")), out_(c.signalOutput("out")), buffer_(c.blockSize()) {
        for (std::size_t k = 0; k < count; ++k) params_[k] = c.param(Op::params[k]);
    }

    void process(const blockContext& ctx) noexcept ESPRESSO_NONBLOCKING override {
        const int n = ctx.numSamples;
        const auto samples = static_cast<std::size_t>(n);
        opParams p{};
        for (int ch = 0; ch < out_.channels; ++ch) {
            if (out_.control) {
                for (std::size_t k = 0; k < count; ++k) p[k] = params_[k].value(ch);
                emit(*out_.control, ch, Op::apply(in_.value(ch), p, ctx.tempo));
                continue;
            }
            const auto x = in_.block(ch, n);
            std::array<std::span<const float>, 4> blocks;
            for (std::size_t k = 0; k < count; ++k) blocks[k] = params_[k].block(ch, n);
            for (std::size_t i = 0; i < samples; ++i) {
                for (std::size_t k = 0; k < count; ++k) p[k] = blocks[k][i];
                buffer_[i] = Op::apply(x[i], p, ctx.tempo);
            }
            emit(out_, ch, buffer_.first(samples));
        }
    }

private:
    signal in_;
    signalOut out_;
    std::array<signal, count> params_;
    blockBuffer buffer_;
};

// --- Reductions over several inputs: add, multiply, mix -----------------

enum class reduction : std::uint8_t { sum, product, mix };

template <reduction R>
class reduce final : public nodeBase {
public:
    explicit reduce(nodeContext& c) : nodeBase(c), out_(c.signalOutput("out")), buffer_(c.blockSize()) {
        for (std::size_t k = 0; k < c.inputCount("in"); ++k) inputs_.push_back(c.signalIn("in", k));
        if constexpr (R == reduction::mix) {
            const auto levels = c.list("levels");
            if (!levels.empty() && levels.size() != inputs_.size()) c.fail("levels must have one entry per input");
            for (std::size_t k = 0; k < inputs_.size(); ++k) {
                levels_.push_back(levels.empty() ? 1.0f : static_cast<float>(levels[k]));
            }
        } else {
            levels_.assign(inputs_.size(), 1.0f);
        }
    }

    void process(const blockContext& ctx) noexcept ESPRESSO_NONBLOCKING override {
        const int n = ctx.numSamples;
        const auto samples = static_cast<std::size_t>(n);
        constexpr float identity = R == reduction::product ? 1.0f : 0.0f;
        for (int ch = 0; ch < out_.channels; ++ch) {
            if (out_.control) {
                float acc = identity;
                for (std::size_t k = 0; k < inputs_.size(); ++k) combine(acc, inputs_[k].value(ch), levels_[k]);
                emit(*out_.control, ch, acc);
                continue;
            }
            const auto acc = buffer_.first(samples);
            std::ranges::fill(acc, identity);
            for (std::size_t k = 0; k < inputs_.size(); ++k) {
                const auto x = inputs_[k].block(ch, n);
                for (std::size_t i = 0; i < samples; ++i) combine(acc[i], x[i], levels_[k]);
            }
            emit(out_, ch, acc);
        }
    }

private:
    static void combine(float& acc, float x, float level) noexcept {
        if constexpr (R == reduction::product) {
            acc *= x;
        } else {
            acc += x * level;
        }
    }

    std::vector<signal> inputs_;
    std::vector<float> levels_;
    signalOut out_;
    blockBuffer buffer_;
};

// --- pan ----------------------------------------------------------------

class pan final : public nodeBase {
public:
    explicit pan(nodeContext& c)
        : nodeBase(c),
          in_(c.signalIn("in")),
          position_(c.param("position")),
          out_(c.audioOut("out")),
          left_(c.blockSize()),
          right_(c.blockSize()) {
        if (out_.channels < 2) c.fail("pan needs an output with two channels");
    }

    void process(const blockContext& ctx) noexcept ESPRESSO_NONBLOCKING override {
        const int n = ctx.numSamples;
        const auto count = static_cast<std::size_t>(n);
        const auto x = in_.block(0, n);
        const auto pos = position_.block(0, n);
        for (std::size_t i = 0; i < count; ++i) {
            const double angle = (std::clamp(pos[i], -1.0f, 1.0f) + 1.0) * pi / 4.0;  // equal power
            left_[i] = static_cast<float>(x[i] * std::cos(angle));
            right_[i] = static_cast<float>(x[i] * std::sin(angle));
        }
        emit(out_, 0, left_.first(count));
        emit(out_, 1, right_.first(count));
    }

private:
    signal in_;
    signal position_;
    audioOutput out_;
    blockBuffer left_;
    blockBuffer right_;
};

// --- limiter -------------------------------------------------------------

// A lookahead peak limiter: every channel is delayed by
// the lookahead and shares one gain. The gain each sample needs, to keep
// the loudest channel at the ceiling, is held at its minimum over the
// lookahead, released toward 1, then averaged over the lookahead, so it
// is already down when a peak arrives and it moves without a step. No
// sample leaves past the ceiling; a signal under it passes delayed and
// unchanged.
class limiter final : public nodeBase {
public:
    explicit limiter(nodeContext& c)
        : nodeBase(c),
          in_(c.signalIn("in")),
          ceiling_(c.param("ceiling")),
          out_(c.audioOut("out")),
          length_(std::max<std::size_t>(
              static_cast<std::size_t>(std::lround(c.number("lookahead") * c.sampleRate())), 1)),
          release_(std::exp(-1.0 / std::max(c.number("release") * c.sampleRate(), 1.0))),
          delayed_(static_cast<std::size_t>(out_.channels) * length_, 0.0f),
          queue_(length_ + 2),
          held_(length_, 1.0f),
          sum_(static_cast<double>(length_)),
          gains_(c.blockSize()),
          buffer_(c.blockSize()) {}

    void adoptState(primitive& outgoing) noexcept ESPRESSO_NONBLOCKING override {
        auto& o = static_cast<limiter&>(outgoing);
        if (o.length_ != length_ || o.out_.channels != out_.channels || !std::isfinite(o.released_)) return;
        std::swap(delayed_, o.delayed_);
        std::swap(queue_, o.queue_);
        std::swap(held_, o.held_);
        front_ = o.front_;
        size_ = o.size_;
        at_ = o.at_;
        released_ = o.released_;
        sum_ = o.sum_;
    }

    void process(const blockContext& ctx) noexcept ESPRESSO_NONBLOCKING override {
        const int n = ctx.numSamples;
        const auto count = static_cast<std::size_t>(n);
        // The loudest channel at each sample.
        std::ranges::fill(gains_.first(count), 0.0f);
        for (int ch = 0; ch < out_.channels; ++ch) {
            const auto x = in_.block(ch, n);
            for (std::size_t i = 0; i < count; ++i) gains_[i] = std::max(gains_[i], std::abs(x[i]));
        }
        const auto ceiling = ceiling_.block(0, n);
        const double scale = 1.0 / static_cast<double>(length_);
        std::size_t at = at_;
        for (std::size_t i = 0; i < count; ++i) {
            const double top = std::max(static_cast<double>(ceiling[i]), 0.0);
            const double peak = gains_[i];
            // A NaN peak needs no reduction: audio-out mutes a non-finite sample.
            const auto needed = static_cast<float>(peak > top ? top / peak : 1.0);
            // The least gain over this sample and the length_ before it: a queue of the gains that can still
            // be the least, ascending, each with its sample; each sample enters and leaves it once.
            while (size_ > 0 && back().gain >= needed) --size_;
            queue_[(front_ + size_) % queue_.size()] = {.gain = needed, .at = at};
            ++size_;
            if (queue_[front_].at + length_ < at) {
                front_ = (front_ + 1) % queue_.size();
                --size_;
            }
            const float least = queue_[front_].gain;
            released_ = least < released_ ? least : least + release_ * (released_ - least);
            const std::size_t slot = at % length_;
            sum_ += released_ - held_[slot];
            held_[slot] = static_cast<float>(released_);
            gains_[i] = static_cast<float>(std::min(sum_ * scale, 1.0));
            ++at;
        }
        for (int ch = 0; ch < out_.channels; ++ch) {
            const auto x = in_.block(ch, n);
            const auto line = std::span(delayed_).subspan(static_cast<std::size_t>(ch) * length_, length_);
            for (std::size_t i = 0; i < count; ++i) {
                const std::size_t slot = (at_ + i) % length_;
                buffer_[i] = line[slot] * gains_[i];
                line[slot] = x[i];
            }
            emit(out_, ch, buffer_.first(count));
        }
        at_ = at;
    }

private:
    signal in_;
    signal ceiling_;
    audioOutput out_;
    std::size_t length_ = 1;  // the lookahead, in samples
    double release_ = 0.0;
    // A gain a sample needs, and the sample's index.
    struct need {
        float gain = 1.0f;
        std::size_t at = 0;
    };
    need& back() noexcept { return queue_[(front_ + size_ - 1) % queue_.size()]; }

    std::vector<float> delayed_;  // each channel's last length_ samples
    std::vector<need> queue_;     // a ring of the gains that can still be the least, ascending from front_
    std::size_t front_ = 0;
    std::size_t size_ = 0;
    std::vector<float> held_;  // the released gain of the last length_ samples
    double sum_ = 0.0;         // the sum of held_
    std::size_t at_ = 0;
    double released_ = 1.0;
    blockBuffer gains_;
    blockBuffer buffer_;
};

// --- crossfade ----------------------------------------------------------

class crossfade final : public nodeBase {
public:
    explicit crossfade(nodeContext& c)
        : nodeBase(c),
          a_(c.signalIn("a")),
          b_(c.signalIn("b")),
          position_(c.param("position")),
          linear_(c.choice("law") == 1),
          out_(c.signalOutput("out")),
          buffer_(c.blockSize()) {}

    void process(const blockContext& ctx) noexcept ESPRESSO_NONBLOCKING override {
        const int n = ctx.numSamples;
        const auto count = static_cast<std::size_t>(n);
        for (int ch = 0; ch < out_.channels; ++ch) {
            if (out_.control) {
                emit(*out_.control, ch, mixAt(a_.value(ch), b_.value(ch), position_.value(ch)));
                continue;
            }
            const auto a = a_.block(ch, n);
            const auto b = b_.block(ch, n);
            const auto pos = position_.block(ch, n);
            for (std::size_t i = 0; i < count; ++i) buffer_[i] = mixAt(a[i], b[i], pos[i]);
            emit(out_, ch, buffer_.first(count));
        }
    }

private:
    float mixAt(float a, float b, float position) const noexcept {
        const double t = std::clamp(static_cast<double>(position), 0.0, 1.0);
        if (linear_) return static_cast<float>(a * (1.0 - t) + b * t);
        return static_cast<float>(a * std::cos(t * pi / 2.0) + b * std::sin(t * pi / 2.0));
    }

    signal a_;
    signal b_;
    signal position_;
    bool linear_ = false;
    signalOut out_;
    blockBuffer buffer_;
};

} // namespace

std::span<const factoryEntry> mathFactories() {
    static const auto factories = std::to_array<factoryEntry>({
        {.type = "add", .make = make<reduce<reduction::sum>>},
        {.type = "multiply", .make = make<reduce<reduction::product>>},
        {.type = "mix", .make = make<reduce<reduction::mix>>},
        {.type = "pan", .make = make<pan>},
        {.type = "limiter", .make = make<limiter>},
        {.type = "crossfade", .make = make<crossfade>},
        {.type = "gain", .make = make<elementwise<gainOp>>},
        {.type = "clip", .make = make<elementwise<clipOp>>},
        {.type = "clamp", .make = make<elementwise<clipOp>>},
        {.type = "dbToAmp", .make = make<elementwise<dbToAmpOp>>},
        {.type = "beatsToSeconds", .make = make<elementwise<beatsToSecondsOp>>},
        {.type = "neg", .make = make<elementwise<negOp>>},
        {.type = "abs", .make = make<elementwise<absOp>>},
        {.type = "exp", .make = make<elementwise<expOp>>},
        {.type = "log", .make = make<elementwise<logOp>>},
        {.type = "sin", .make = make<elementwise<sinOp>>},
        {.type = "cos", .make = make<elementwise<cosOp>>},
        {.type = "tanh", .make = make<elementwise<tanhOp>>},
        {.type = "floor", .make = make<elementwise<floorOp>>},
        {.type = "round", .make = make<elementwise<roundOp>>},
        {.type = "subtract", .make = make<elementwise<subtractOp>>},
        {.type = "divide", .make = make<elementwise<divideOp>>},
        {.type = "pow", .make = make<elementwise<powOp>>},
        {.type = "min", .make = make<elementwise<minOp>>},
        {.type = "max", .make = make<elementwise<maxOp>>},
        {.type = "quantize", .make = make<elementwise<quantizeOp>>},
        {.type = "scale", .make = make<elementwise<scaleOp>>},
        {.type = "scaleExp", .make = make<elementwise<scaleExpOp>>},
    });
    return factories;
}

} // namespace primitives
