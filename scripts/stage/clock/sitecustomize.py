# Lets the stage's Synapse live in the past while its story is told. The file has an offset in seconds.
import os, time
_real, _path = time.time, os.environ.get('STAGE_CLOCK')
_seen = [0.0, 0.0]
def _now():
    tick = time.monotonic()
    if _path and tick - _seen[0] > 0.05:
        _seen[0] = tick
        try:
            with open(_path) as f: _seen[1] = float(f.read() or 0)
        except (OSError, ValueError): pass
    return _real() + _seen[1]
time.time = _now
