# Performance

This chapter shows how to set up a Linux system so that the server meets its deadlines, and how to watch its load while a piece plays.

A block of audio is due once every block period. At 48 kHz, a block of 256 samples has a period of 5.3 ms. The server must compute each block within its period. Otherwise, the device plays a gap, called an xrun. This chapter also describes how the server spreads a block across processors.

## Threads

Use `--threads` to spread each block across processors. The output is the same at every thread count.

The server runs each block on `--threads` threads: the audio thread and the workers. When the server builds a plan, it groups the plan's nodes into tasks and orders the tasks by the resources they share. Two nodes keep their array order when they use the same pipe, buffer, I/O port, or the device's outputs, and at least one of them writes to it. A thread runs a task once every task that it waits for has finished. The audio thread also runs tasks, so a late worker delays a block by at most the task it is running.

The server estimates how much time the tasks save on `--threads` threads, counting the cost of passing data between processors. If the estimated saving is less than 4 µs a block, the plan runs every node on the audio thread in array order, as with `--threads 1`. If fewer threads are estimated to save within 4 µs a block of what all the threads save, the tasks run on the fewest such threads, and the other workers sleep.

When several nodes write to one audio pipe, each node writes to a private pipe, and the server adds the private pipes in array order. The output is therefore bit-identical at every thread count, offline and live. With `--threads 1`, the server runs every node on the audio thread in array order.

In a live server, workers request real-time scheduling, as the audio thread does. On Linux, this needs an rtprio limit ([Tune the Linux system](#tune-the-linux-system)), and the server reports when the request is refused. A worker without real-time priority shares its processor with ordinary threads, so a busy system can delay it past a block's deadline. With `--threads 1`, every node runs on the audio thread instead. A worker with no node to run spins for `--worker-spin` microseconds, then sleeps until the next block.

## Tune the Linux system

Three Linux system settings decide whether blocks meet their deadlines. Check each one:

- **Real-time scheduling.** Workers run at real-time priority only within the rtprio limit (`ulimit -r`). The device callback runs at real-time priority only through JACK.
- **The `performance` frequency governor.** It keeps each processor at its highest frequency. Other governors lower the frequency of a processor that is idle between blocks, and raise it only after the load returns. This lengthens the blocks that follow. `cpupower frequency-set -g performance` selects the `performance` governor until the next boot.
- **A CPU latency request.** A worker that sleeps between blocks leaves its processor idle. The deeper the idle state, the later the worker starts the next block. A process can write a latency in microseconds to `/dev/cpu_dma_latency`. While the process keeps the file open, the kernel keeps every processor out of idle states that take longer than that latency to leave. By default, only root can write to the file. `sudo sh -c 'exec 3>/dev/cpu_dma_latency; printf 0 >&3; exec sleep infinity'` holds a request of 0 until the command is stopped. The server makes no such request.

To give the workers and the no-audio timer real-time priority, grant the user an rtprio limit. The limit comes from `/etc/security/limits.conf` and `/etc/security/limits.d/`. If a line such as `@audio - rtprio 95` grants the limit to the `audio` group, add the user to the group and log in again:

```bash
sudo usermod -aG audio "$USER"
```

After that, `ulimit -r` prints the limit. The server reports any thread whose request for real-time scheduling is refused.

## Watch the load

Watch the load to see how close each block comes to its deadline.

The server's counters, which `/counters` carries to the editors, contain the thread count, the number of blocks in which the audio thread waited for a worker, and each thread's load. A thread's load is its share of the block period spent running nodes. The terminal editor's status bar shows the busiest thread's load. When there is more than one thread, it also shows the thread count. The GUI editor's status bar shows the busiest thread's load, and its server popover shows the thread count.

`pw-top` shows the server's JACK client, `espresso-server`, with its load and xruns as PipeWire measures them.

## Run the load test

Run the load test to measure how render time scales with the thread count on a machine.

`scripts/straintest.sh` times offline renders of `examples/straintest`, the engine's load-test piece, on 1, 2, 4, 8, and 16 threads. For each thread count, it prints the mean render time and the speedup over one thread.
