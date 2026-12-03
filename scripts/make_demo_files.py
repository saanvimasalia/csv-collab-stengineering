"""Generates the demo CSVs in sample-data/ from the original data.csv.

  data_tab_a.csv  - edits ids 1, 2, 3, 10; adds 501-503; one bad email; one duplicate id
  data_tab_b.csv  - edits ids 1 (differently from A), 3, 20; adds 503 (different from A), 504
  invalid/*       - files that must be rejected as a whole

Run: python3 scripts/make_demo_files.py
"""
import csv
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLE = os.path.join(ROOT, "sample-data")
FIELDS = ["postId", "id", "name", "email", "body"]


def load():
    with open(os.path.join(SAMPLE, "data.csv"), newline="", encoding="utf-8-sig") as f:
        return {int(r["id"]): r for r in csv.DictReader(f)}


def write(name, rows):
    with open(os.path.join(SAMPLE, name), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, quoting=csv.QUOTE_ALL)
        w.writeheader()
        w.writerows(rows)


def main():
    base = load()
    a = {k: dict(v) for k, v in base.items()}
    a[1]["email"] = "eliseo.new@gardner.biz"
    a[2]["name"] = "quo vero reiciendis velit similique earum (edited by A)"
    a[3]["body"] = a[3]["body"].replace("quia molestiae reprehenderit", "quia molestiae REVISED")
    a[10]["postId"] = "3"
    a[10]["email"] = "carmen.k@caroline.name"
    rows_a = [a[k] for k in sorted(a)]
    rows_a += [
        {"postId": "101", "id": "501", "name": "new comment from A", "email": "alpha@example.com", "body": "added in upload A"},
        {"postId": "101", "id": "502", "name": "another new one", "email": "beta@example.com", "body": "also added in A"},
        {"postId": "101", "id": "503", "name": "A's version of 503", "email": "gamma@example.com", "body": "A wrote this"},
        {"postId": "101", "id": "504", "name": "bad email row", "email": "not-an-email", "body": "should be rejected"},
        {"postId": "101", "id": "501", "name": "duplicate of 501", "email": "dup@example.com", "body": "duplicate id in file"},
    ]
    write("data_tab_a.csv", rows_a)

    b = {k: dict(v) for k, v in base.items()}
    b[1]["email"] = "eliseo@gardner-corp.biz"
    b[3]["name"] = "odio adipisci rerum aut animi (B)"
    b[20]["body"] = "completely rewritten body by B"
    rows_b = [b[k] for k in sorted(b)]
    rows_b += [
        {"postId": "101", "id": "503", "name": "B's version of 503", "email": "gamma@example.com", "body": "B wrote this instead"},
        {"postId": "102", "id": "504", "name": "new comment from B", "email": "delta@example.com", "body": "added in upload B"},
    ]
    write("data_tab_b.csv", rows_b)

    inv = os.path.join(SAMPLE, "invalid")
    os.makedirs(inv, exist_ok=True)
    with open(os.path.join(inv, "wrong_header.csv"), "w") as f:
        f.write('"post","identifier","name","email","body"\n"1","1","x","a@b.co","y"\n')
    with open(os.path.join(inv, "malformed_quotes.csv"), "w") as f:
        f.write('"postId","id","name","email","body"\n"1","1","unclosed,"a@b.co","y"\n')
    with open(os.path.join(inv, "header_only.csv"), "w") as f:
        f.write('"postId","id","name","email","body"\n')
    open(os.path.join(inv, "empty.csv"), "w").close()
    with open(os.path.join(inv, "all_rows_invalid.csv"), "w") as f:
        f.write('"postId","id","name","email","body"\n"x","1","n","bad","b"\n"1","-2","n","a@b.co","b"\n')
    with open(os.path.join(inv, "notes.txt"), "w") as f:
        f.write("this is not a csv\n")
    print("wrote demo files to", SAMPLE)


if __name__ == "__main__":
    main()
