/* RigDeck: the engine has one thread, so nothing to guard. */
#pragma once
struct audio_spin_mutex { void lock() {} void unlock() {} };
