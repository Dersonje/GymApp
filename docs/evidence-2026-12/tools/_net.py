# Shared, rate-limited fetch for the research tools. One request at a time per
# host across ALL processes (file lock), so many agents can share NCBI's
# 3 requests/second limit without getting blocked.
import fcntl, json, os, time, urllib.request, urllib.error
LOCKDIR = os.path.dirname(os.path.abspath(__file__))
GAP = {"eutils": 0.40, "epmc": 0.15, "crossref": 0.15, "epmc_v": 0.15, "crossref_v": 0.15}
def fetch(url, host, raw=False, tries=4):
    with open(os.path.join(LOCKDIR, "." + host + ".lock"), "w") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        try:
            for k in range(tries):
                try:
                    req = urllib.request.Request(url, headers={"User-Agent": "gymapp-research/1.0"})
                    body = urllib.request.urlopen(req, timeout=30).read().decode("utf8", "replace")
                    return body if raw else json.loads(body)
                except urllib.error.HTTPError as e:
                    if e.code == 404: return None
                    time.sleep(2.0 * (k + 1))
                except Exception:
                    time.sleep(2.0 * (k + 1))
            return None
        finally:
            time.sleep(GAP[host])
