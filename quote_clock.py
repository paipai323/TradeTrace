"""Validate broker clock offsets using observed, advancing live quotes."""
import math
import time


class QuoteClock:
    def __init__(self):
        self.samples = {}
        self.offsets = {}
        self.future_seen = set()

    def timestamp(self, key, raw, now=None, observed=None):
        now = time.time() if now is None else now
        observed = time.monotonic() if observed is None else observed
        if not all(isinstance(value,(int,float)) and math.isfinite(value) for value in (raw,now,observed)):
            return raw
        previous = self.samples.get(key)
        self.samples[key] = (raw, observed, now)
        offset = self.offsets.get(key, 0)
        if not offset and -5 <= now-raw <= 30:
            if key in self.future_seen and previous and raw==previous[0]:return 0
            self.future_seen.discard(key)
            return raw
        # Only confirm a future broker clock after its tick timestamp advances
        # at a plausible live pace. Never rebase an unchanged/frozen tick to now.
        candidate = round((raw-now)/900)*900
        if raw>now+5:self.future_seen.add(key)
        # A delayed feed can initially look like a smaller clock offset.
        # Confirm the larger offset from advancing ticks after it catches up.
        # Never learn a smaller offset from an already-normalized stale quote.
        if raw-offset > now+5 and offset < candidate <= 14*3600 and abs(raw-candidate-now)<=30 and previous:
            elapsed=observed-previous[1];advance=raw-previous[0]
            if abs(previous[0]-candidate-previous[2]) <= 30 and 0<elapsed<=30 and 0<advance<=elapsed+5:
                offset=candidate;self.offsets[key]=offset
        return raw-offset
