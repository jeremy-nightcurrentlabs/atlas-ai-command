A Python script with a proper command line
Rules that are often broken:
- Use argparse from the standard library; `--help` then comes for free. Do not read sys.argv by hand.
- Put the work in functions and start it under `if __name__ == "__main__":`, so the file can be imported and tested.
- Errors go to stderr and the script ends with a number: 0 for success, 1 when something failed (argparse itself uses 2 for wrong options).
- Open text files with `encoding="utf-8"`. Without it Windows guesses another one and umlauts break.
- Use pathlib.Path for file names; it works on Windows and Linux alike.
- Only the standard library, unless the project already uses a package.

```python
#!/usr/bin/env python3
"""Count the words in text files."""
import argparse
import sys
from pathlib import Path


def count_words(text: str) -> int:
    return len(text.split())


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+", type=Path, help="the files to read")
    parser.add_argument("-m", "--min", type=int, default=0, help="leave out files with fewer words than this")
    parser.add_argument("-q", "--quiet", action="store_true", help="print the total only")
    args = parser.parse_args(argv)

    total, failed = 0, False
    for file in args.files:
        try:
            count = count_words(file.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError) as error:
            print(f"{file}: {error}", file=sys.stderr)
            failed = True
            continue
        total += count
        if not args.quiet and count >= args.min:
            print(f"{count}\t{file}")
    print(f"{total}\ttotal")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
```

To check it: run it with `--help`, with a real file, and with a file that does not exist. On Windows the command is often `python` or `py`, on Linux `python3`.
