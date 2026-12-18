package hub

import "sync"

type referencedLock struct {
	mu    sync.Mutex
	users int
}
type keyedLocks struct {
	mu      sync.Mutex
	entries map[string]*referencedLock
}

func (k *keyedLocks) lock(key string) func() {
	k.mu.Lock()
	if k.entries == nil {
		k.entries = map[string]*referencedLock{}
	}
	entry := k.entries[key]
	if entry == nil {
		entry = &referencedLock{}
		k.entries[key] = entry
	}
	entry.users++
	k.mu.Unlock()
	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		k.mu.Lock()
		entry.users--
		if entry.users == 0 {
			delete(k.entries, key)
		}
		k.mu.Unlock()
	}
}
