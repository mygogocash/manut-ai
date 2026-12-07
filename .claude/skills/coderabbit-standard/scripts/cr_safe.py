"""Writes a study file the safe way for cr-pull.py and cr-stats.py. The default folder is under /tmp, where another
account could plant a link, so the folder must be the user's own and not a link (it is made private when missing). The
file must not be a link or belong to someone else, and it is written to a temporary file beside it and moved into place
only when complete, so a failure leaves the previous file whole (CodeRabbit on #603)."""
import os
import sys
import tempfile


def refuse(msg):
    print(f"{msg}: nothing written", file=sys.stderr)
    sys.exit(1)


def write_atomically(path, chunks):
    folder = os.path.dirname(os.path.abspath(path))
    if os.path.islink(folder):
        refuse(f"{folder} is a link")
    if not os.path.exists(folder):
        os.makedirs(folder, mode=0o700)
    if os.stat(folder).st_uid != os.getuid():
        refuse(f"{folder} is not yours")
    if os.path.islink(path):
        refuse(f"{path} is a link")
    if os.path.exists(path) and os.stat(path).st_uid != os.getuid():
        refuse(f"{path} is not yours")
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".cr-")
    try:
        with os.fdopen(fd, "w") as f:
            for chunk in chunks:
                f.write(chunk)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise
