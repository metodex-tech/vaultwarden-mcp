"""Check new PR commits for AI tool names used as Git co-authors."""
import re
import subprocess
import sys


AI_NAMES = {
    "ai assistant", "chatgpt", "claude", "claude code", "codex",
    "copilot", "github copilot", "gemini", "cursor",
}
AI_EMAILS = {
    "noreply@anthropic.com", "noreply@openai.com",
    "copilot@github.com", "noreply@cursor.com",
}
TRAILER = re.compile(r"^co-authored-by\s*:\s*(.+)$", re.IGNORECASE)
IDENTITY = re.compile(r"(.*?)\s*<([^<>]+)>\s*$")


def git(*args, input_text=None):
    return subprocess.run(
        ["git", *args], input=input_text, text=True, encoding="utf-8",
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
    ).stdout


def ai_coauthor(message):
    # Git parses the final trailer block rather than prose or code examples.
    for line in git("interpret-trailers", "--parse", input_text=message).splitlines():
        trailer = TRAILER.fullmatch(line)
        if not trailer:
            continue
        value = trailer.group(1).strip()
        identity = IDENTITY.fullmatch(value)
        name = identity.group(1) if identity else value
        email = identity.group(2).strip().casefold() if identity else ""
        if " ".join(name.casefold().split()) in AI_NAMES or email in AI_EMAILS:
            return True
    return False


def self_test():
    cases = [
        ("docs: update", False),
        ("docs: update\n\nCo-authored-by: Alex Example <alex@example.com>", False),
        ("docs: update\n\nCo-authored-by: Claude Example <claude@example.com>", False),
        ("docs: update\n\nSigned-off-by: Claude <noreply@anthropic.com>", False),
        ("docs: update\n\nCo-authored-by: Claude <noreply@anthropic.com>", True),
        ("docs: update\n\nco-authored-by: cLaUdE CoDe <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: ChatGPT <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: Codex <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: GitHub Copilot <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: Cursor <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: Gemini <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: AI Assistant <agent@example.com>", True),
        ("docs: update\n\nCo-authored-by: Agent <noreply@openai.com>", True),
        ("docs: update\n\nCo-authored-by: Alex <alex@example.com>\n"
         "Co-authored-by: Codex <agent@example.com>", True),
        ("docs: update\n\nExample:\nCo-authored-by: Codex <agent@example.com>\n"
         "This is an example, not a trailer.\n\nSigned-off-by: Alex <alex@example.com>", False),
    ]
    for index, (message, expected) in enumerate(cases, 1):
        if ai_coauthor(message) != expected:
            raise SystemExit(f"Authorship self-test {index} failed.")
    print(f"Authorship self-test: {len(cases)}/{len(cases)} passed")


def main():
    if sys.argv[1:] == ["--self-test"]:
        self_test()
        return
    if len(sys.argv) != 3 or any(
        not re.fullmatch(r"[0-9a-f]{40}", sha) for sha in sys.argv[1:]
    ):
        raise SystemExit("Usage: check-commit-authorship.py BASE_SHA HEAD_SHA")
    base, head = sys.argv[1:]
    commits = git("rev-list", f"{base}..{head}").splitlines()
    rejected = []
    for sha in commits:
        if ai_coauthor(git("show", "-s", "--format=%B", sha)):
            rejected.append(sha)
    if rejected:
        print("AI tool names must not be used as co-author identities in new commits:")
        for sha in rejected:
            print(sha)
        raise SystemExit(1)
    print(f"Authorship: {len(commits)} new commit(s) passed")


if __name__ == "__main__":
    main()
