"""Build the web app's data files from GGG's poe2-skilltree-export clone.

Usage:  python scripts/build_data.py [path-to-export]
Default export path: ../GAME_poe2_skilltree_export (sibling ASGARD project).

Writes:
  web/data/tree.json     slimmed tree (nodes, groups, classes, overrides)
  web/data/weapons.json  weapon base types (copied from data/weapon_bases.json)
  web/assets/*           sprite atlases (.webp + .json) copied from the export
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXPORT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / "GAME_poe2_skilltree_export"
WEB = ROOT / "web"


def node_type(n):
    if n.get("isKeystone"):
        return "k"
    if n.get("isMastery"):
        return "m"
    if n.get("isJewelSocket"):
        return "j"
    if n.get("isAscendancyStart"):
        return "a"
    if "classStartIndex" in n:
        return "c"
    if n.get("isNotable"):
        return "n"
    return "s"


def slim_skill(n):
    """Fields shared by nodes and skillOverrides."""
    out = {"n": n.get("name") or "", "s": n.get("stats") or [], "ic": n.get("icon") or ""}
    if n.get("isNotable"):
        out["nt"] = 1
    if n.get("flavourText"):
        out["fl"] = n["flavourText"]
    for src, dst in (("grantedStrength", "gs"), ("grantedDexterity", "gd"), ("grantedIntelligence", "gi"),
                     ("grantedPassivePoints", "gpp")):
        if n.get(src):
            out[dst] = n[src]
    if n.get("grantedSkill"):
        out["sk"] = n["grantedSkill"].get("typeLine", "")
    return out


def main():
    src = EXPORT / "data.json"
    if not src.exists():
        sys.exit(f"Export not found: {src}")
    d = json.loads(src.read_text(encoding="utf-8"))
    nodes_in = d["nodes"]

    nodes = {}
    for key, n in nodes_in.items():
        if key == "root":
            continue
        adj = sorted({*n.get("out", []), *n.get("in", [])} - {"root"}, key=int)
        o = slim_skill(n)
        o.update({
            "t": node_type(n),
            "x": round(n["x"], 1),
            "y": round(n["y"], 1),
            "g": n["group"],
            "o": n["orbit"],
            "e": [int(a) for a in adj],
        })
        if n.get("ascendancyId"):
            o["asc"] = n["ascendancyId"]
        if n.get("connections"):
            # curve hints: [to, centreX, centreY]; orbit 0 means straight
            o["cv"] = [[int(c["to"]), round(c["orbitX"], 1), round(c["orbitY"], 1)]
                       for c in n["connections"] if c.get("orbit")]
        flags = {
            "isFree": "free", "isGenericAttribute": "attr", "isMultipleChoice": "mc",
            "isMultipleChoiceOption": "mco", "isBlighted": "bl", "hideConnection": "hc",
        }
        for src_k, dst_k in flags.items():
            if n.get(src_k):
                o[dst_k] = 1
        if "multipleChoiceParent" in n:
            o["mcp"] = n["multipleChoiceParent"]
        if "classStartIndex" in n:
            o["csi"] = n["classStartIndex"]
        if n.get("unlockConstraint"):
            o["uc"] = n["unlockConstraint"]
        if n.get("variantEffects"):
            o["var"] = [{"id": v["effect"], "s": v["stats"]} for v in n["variantEffects"]]
        if n.get("activeEffectImage"):
            o["ae"] = n["activeEffectImage"]
        if n.get("passivePointsGranted"):
            o["ppg"] = n["passivePointsGranted"]
        if n.get("weaponPassivePointsGranted"):
            o["wppg"] = n["weaponPassivePointsGranted"]
        nodes[key] = o

    overrides = {k: slim_skill(v) for k, v in d["skillOverrides"].items()}

    classes = []
    for c in d["classes"]:
        classes.append({
            "name": c["name"],
            "str": c["base_str"], "dex": c["base_dex"], "int": c["base_int"],
            "op": c.get("overridePairs") or {},
            # idx: 1-based position in GGG's list = frame "Class<idx>" in assets/background-<class>.json
            # off: vector from the ascendancy start node to the centre of its art circle
            "asc": [{"id": a["id"], "name": a["name"], "op": a.get("overridePairs") or {},
                     "fl": a.get("flavourText"), "idx": i + 1,
                     "off": [round(a.get("offsetX", 0), 2), round(a.get("offsetY", 0), 2)]}
                    for i, a in enumerate(c["ascendancies"]) if a.get("name")],
        })

    groups = {k: [round(g["x"], 1), round(g["y"], 1)] for k, g in d["groups"].items()}

    out = {
        "version": "1.0.0 preview",
        "bounds": [d["min_x"], d["min_y"], d["max_x"], d["max_y"]],
        "classes": classes,
        "groups": groups,
        "nodes": nodes,
        "overrides": overrides,
    }
    (WEB / "data").mkdir(parents=True, exist_ok=True)
    (WEB / "data" / "tree.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False),
                                            encoding="utf-8")
    shutil.copy(ROOT / "data" / "weapon_bases.json", WEB / "data" / "weapons.json")

    (WEB / "assets").mkdir(parents=True, exist_ok=True)
    for f in (EXPORT / "assets").iterdir():
        if f.suffix in (".webp", ".json"):
            shutil.copy(f, WEB / "assets" / f.name)

    size = (WEB / "data" / "tree.json").stat().st_size
    print(f"tree.json: {len(nodes)} nodes, {len(overrides)} overrides, {size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
