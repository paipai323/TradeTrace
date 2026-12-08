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
        self.samples[key] = (raw, observed)
        if key in self.offsets:
            return raw-self.offsets[key]
        if -30 <= now-raw <= 30 and raw <= now+5:
            if key in self.future_seen and previous and raw==previous[0]:return 0
            self.future_seen.discard(key)
            return raw
        offset = self.offsets.get(key,0)
        # Only confirm a future broker clock after its tick timestamp advances
        # at a plausible live pace. Never rebase an unchanged/frozen tick to now.
        candidate = round((raw-now)/900)*900
        if raw>now+5:self.future_seen.add(key)
        if raw>now+5 and 0<candidate<=14*3600 and abs(raw-candidate-now)<=30 and previous:
            elapsed=observed-previous[1];advance=raw-previous[0]
            if 0<elapsed<=30 and 0<advance<=elapsed+5:
                offset=candidate;self.offsets[key]=offset
        return raw-offset
