"""Формирует историю опубликованных релизов только для сборки Pages."""

import argparse
from html import escape
from datetime import date
import json
import os
from pathlib import Path
import re
import sys
from urllib.request import Request, urlopen


VERSION = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
MERGE_SUBJECT = re.compile(r"^\s*(?:[-*+]\s+)?Merge (?:pull request #\d+\b|(?:remote-tracking )?branch\s+)")
DOCS = Path(__file__).resolve().parent


def release_notes(body):
    return "\n".join(line for line in (body or "").splitlines()
                     if not MERGE_SUBJECT.match(line)).strip()


def notification_title(release, tag):
    name = " ".join((release.get("name") or "").split())
    prefix = rf"^(?:(?:Odyssey|Release)\s+)?{re.escape(tag)}(?=$|[\s:—–-])"
    description = re.sub(prefix, "", name, count=1, flags=re.I).lstrip(" :—–-")
    return f"{tag} — {description}" if description else tag


def notification_notes(release, tag):
    if (not VERSION.fullmatch(tag) or release.get("tag_name") != tag
            or release.get("draft") or release.get("prerelease") or not release.get("published_at")):
        raise ValueError("Релиз ещё не опубликован")
    notes = release_notes(release.get("body"))
    section = re.search(r"(?m)^###\s+(?:📝\s*)?Что нового\s*$", notes)
    if section:
        notes = re.split(r"(?m)^#{1,3} ", notes[section.end():], maxsplit=1)[0].strip()
    return notes


def fetch_releases(repository, token):
    for page in range(1, 101):
        url = f"https://api.github.com/repos/{repository}/releases?per_page=100&page={page}"
        request = Request(url, headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
        })
        with urlopen(request, timeout=20) as response:
            batch = json.load(response)
        yield from batch
        if len(batch) < 100:
            return
    raise ValueError("Превышен лимит страниц истории релизов")


def render(releases, repository, expected_tag="", output=DOCS):
    published = {}
    for release in releases:
        tag = release.get("tag_name", "")
        match = VERSION.fullmatch(tag)
        if not match or release.get("draft") or release.get("prerelease") or not release.get("published_at"):
            continue
        published[tag] = (tuple(map(int, match.groups())),
                          date.fromisoformat(release["published_at"][:10]),
                          release_notes(release.get("body")))
    if expected_tag and expected_tag not in published:
        raise ValueError(f"Официальный релиз {expected_tag} ещё не опубликован")
    tags = sorted(published, key=lambda tag: published[tag][0], reverse=True)
    for folder, title, current, missing, archive in (
        (output, "Что нового", "Последний официальный выпуск", "Описание выпуска недоступно.", "Все выпуски"),
        (output / "en", "What's New", "Latest official release", "Release notes are unavailable.", "All releases"),
    ):
        folder.mkdir(parents=True, exist_ok=True)
        releases_url = f"https://github.com/{repository}/releases"
        lines = [f"# {title}", "", f"{current}: **{tags[0]}**." if tags else missing,
                 "", f"[{archive}]({releases_url})", ""]
        for tag in tags:
            _, published_at, notes = published[tag]
            lines.extend([f"## {tag}", "", f"[GitHub Release]({releases_url}/tag/{tag}) · {published_at}", ""])
            if notes:
                # Текст релиза сохраняется без исполнения HTML и расширений Markdown.
                fence = "`" * max(3, max(map(len, re.findall(r"`+", notes)), default=0) + 1)
                lines.extend([fence, notes, fence, ""])
            else:
                lines.extend([missing, ""])
        (folder / "whats-new.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixture", type=Path)
    parser.add_argument("--output", type=Path, default=DOCS)
    parser.add_argument("--notification-tag")
    parser.add_argument("--notification-titles-dir", type=Path)
    args = parser.parse_args()
    if args.notification_tag:
        release = json.load(sys.stdin)
        print(notification_notes(release, args.notification_tag) or "- Изменения не указаны.")
        if args.notification_titles_dir:
            title = notification_title(release, args.notification_tag)
            (args.notification_titles_dir / "telegram-title.txt").write_text(escape(title), encoding="utf-8")
            markdown = re.sub(r"([\\`*_\[\]()~])", r"\\\1", title)
            (args.notification_titles_dir / "max-title.txt").write_text(markdown, encoding="utf-8")
        sys.exit(0)
    repo = os.environ.get("GITHUB_REPOSITORY", "Egorich88/odyssey-kafka")
    releases = json.loads(args.fixture.read_text(encoding="utf-8")) if args.fixture else fetch_releases(repo, os.environ["GH_TOKEN"])
    render(releases, repo, os.environ.get("RELEASE_TAG", ""), args.output)
