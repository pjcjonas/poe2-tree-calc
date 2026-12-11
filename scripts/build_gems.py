"""Build web/data/gems.json from Path of Building (PoE2) data files.

Usage:  python scripts/build_gems.py [pob-src-dir]

With no argument it downloads the files it needs from GitHub, pinned to POB_SHA below, into
.cache/pob/<sha>/ (git-ignored). Path of Building is MIT licensed; its game data is
(c) Grinding Gear Games. See README "Credits".

Writes web/data/gems.json:
  skillTypes  list of SkillType names (index = PoB's numeric id)
  gems        gem id -> name, kind, tags, requirements, family, granted effect ids
  effects     granted effect id -> skill types, support rules, per-level data, stat sets
  statMap     PoB's global stat -> modifier mapping (SkillStatMap.lua)
  quests      campaign quest rewards (QuestRewards.lua)
  changes     1.0.0 change notes per gem name (data/gem_changes_1_0.json, from poe2db)
  constants   base character constants used by the character sheet
"""
import json
import math
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from pob_lua import Call, Func, Name, num, parse  # noqa: E402

POB_REPO = "PathOfBuildingCommunity/PathOfBuilding-PoE2"
POB_SHA = "45fa34211c8f920adbe704b239be1159bfb96861"   # dev, 2026-12-11
FILES = ["Data/Global.lua", "Data/Misc.lua", "Data/Gems.lua", "Data/SkillStatMap.lua", "Data/QuestRewards.lua"] + [
    f"Data/Skills/{n}.lua" for n in ("act_str", "act_dex", "act_int", "sup_str", "sup_dex", "sup_int", "other")]

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data" / "gems.json"


def fetch_sources(dest: Path):
    for f in FILES:
        p = dest / f
        if p.exists():
            continue
        p.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://raw.githubusercontent.com/{POB_REPO}/{POB_SHA}/src/{f}"
        print("download", f)
        with urllib.request.urlopen(url) as r:
            p.write_bytes(r.read())


def load(src: Path, f):
    return parse((src / f).read_text(encoding="utf-8"))


# ---------------------------------------------------------------- enums
def skill_type_names(global_env):
    st = global_env["SkillType"]
    names = [None] * (max(num(v) for v in st.values()) + 1)
    for k, v in st.items():
        names[num(v)] = k
    return names


def flag_names(v, prefix):
    """ModFlag.Attack / bor(ModFlag.Attack, ModFlag.Hit) / 0 / nil -> ["Attack", "Hit"]."""
    out = []

    def walk(x):
        if isinstance(x, Name) and x.name.startswith(prefix + "."):
            out.append(x.name[len(prefix) + 1:])
        elif isinstance(x, Call):
            for a in x.args:
                walk(a)
    walk(v)
    return out


def plain(v):
    """Lua value -> JSON-able value (names become strings, calls become {fn, args})."""
    if isinstance(v, Name):
        return v.name.split(".")[-1] if v.name.startswith("SkillType.") else v.name
    if isinstance(v, Call):
        return {"fn": v.fn, "args": [plain(a) for a in v.args]}
    if isinstance(v, Func):
        return None
    if isinstance(v, dict):
        return {str(k): plain(x) for k, x in v.items() if not isinstance(x, Func)}
    if isinstance(v, list):
        return [plain(x) for x in v]
    return num(v)


def convert_mod(c):
    """mod(name, type, value, flags, keywordFlags, tag...) / skill(name, value, tag...) / flag(name, tag...)."""
    if not isinstance(c, Call):
        return None
    a = c.args
    if c.fn == "mod":
        out = {"m": a[0], "t": a[1], "v": plain(a[2]) if len(a) > 2 else None}
        rest = a[3:]
        if rest and not isinstance(rest[0], dict):
            f = flag_names(rest[0], "ModFlag")
            if f:
                out["f"] = f
            rest = rest[1:]
        if rest and not isinstance(rest[0], dict):
            k = flag_names(rest[0], "KeywordFlag")
            if k:
                out["k"] = k
            rest = rest[1:]
        tags = [plain(t) for t in rest if isinstance(t, dict)]
        if tags:
            out["tags"] = tags
        return out
    if c.fn == "skill":
        out = {"skill": a[0], "v": plain(a[1]) if len(a) > 1 else None}
        tags = [plain(t) for t in a[2:] if isinstance(t, dict)]
        if tags:
            out["tags"] = tags
        return out
    if c.fn == "flag":
        out = {"m": a[0], "t": "FLAG", "v": True}
        rest = a[1:]
        if rest and not isinstance(rest[0], dict):
            f = flag_names(rest[0], "ModFlag")
            if f:
                out["f"] = f
            rest = rest[1:]
        if rest and not isinstance(rest[0], dict):
            k = flag_names(rest[0], "KeywordFlag")
            if k:
                out["k"] = k
            rest = rest[1:]
        tags = [plain(t) for t in rest if isinstance(t, dict)]
        if tags:
            out["tags"] = tags
        return out
    return None


def convert_stat_map(sm):
    out = {}
    for stat, entry in sm.items():
        items = list(entry.values()) if isinstance(entry, dict) else list(entry)
        mods = [m for m in (convert_mod(x) for x in items) if m]
        e = {"mods": mods}
        if isinstance(entry, dict):
            for k in ("div", "mult", "value", "base"):
                if k in entry and not isinstance(entry[k], (Func, Call)):
                    e[k] = num(entry[k])
        out[stat] = e
    return out


# ---------------------------------------------------------------- skills
def interp_levels(stat_set, effect_levels, eff_base):
    """Per-level stat values with PoB's interpolation applied (1 raw, 3 effectiveness)."""
    stats = stat_set.get("stats") or []
    levels = stat_set.get("levels") or {}
    out = []
    for lvl in sorted(levels):
        row = levels[lvl]
        interp = row.get("statInterpolation") or []
        lv_req = num((effect_levels.get(lvl) or {}).get("levelRequirement", 1)) or 1
        actor = row.get("actorLevel", lv_req) if len(levels) >= 5 else lv_req
        vals = []
        for i, _ in enumerate(stats):
            v = row.get(i + 1, 1)
            if i < len(interp) and num(interp[i]) == 3:
                eff = (eff_base * (stat_set.get("baseEffectiveness") or 1)
                       * (1 + (stat_set.get("incrementalEffectiveness") or 0) * (actor - 1))
                       * (1 + (stat_set.get("damageIncrementalEffectiveness") or 0)) ** (actor - 1))
                v = math.floor(eff * v + 0.5)
            vals.append(num(v) if isinstance(v, (int, float)) else 1)
        out.append(vals)
    return out


def type_list(v):
    """{[SkillType.X]=true} -> ["X", ...]; {SkillType.X, SkillType.AND, ...} (postfix expression) -> names in order."""
    if isinstance(v, dict):
        return [str(k).split(".")[-1] for k, x in v.items() if x is True]
    if isinstance(v, list):
        return [plain(x) for x in v]
    return []


def convert_effect(e, eff_base, names):
    lv = e.get("levels") or {}
    levels = []
    for i in sorted(lv):
        row = lv[i] if isinstance(lv[i], dict) else {}
        r = {"r": num(row.get("levelRequirement", 0))}
        if isinstance(row.get("cost"), dict):
            r["c"] = {k: num(v) for k, v in row["cost"].items()}
        for src, dst in (("baseMultiplier", "bm"), ("critChance", "crit"), ("attackSpeedMultiplier", "asm"),
                         ("cooldown", "cd"), ("storedUses", "uses"), ("spiritReservationFlat", "spirit"),
                         ("manaMultiplier", "mm"), ("reservationMultiplier", "rm"), ("attackTime", "at"),
                         ("damageEffectiveness", "de")):
            if src in row and isinstance(row[src], (int, float)):
                r[dst] = num(row[src])
        levels.append(r)

    sets = []
    for k in sorted((e.get("statSets") or {})):
        s = e["statSets"][k]
        cs = [[c[0], num(c[1])] for c in (s.get("constantStats") or []) if isinstance(c, list) and len(c) >= 2]
        ss = {
            "label": s.get("label"),
            "flags": sorted(k2 for k2, v in (s.get("baseFlags") or {}).items() if v is True),
            "cs": cs,
            "st": list(s.get("stats") or []),
            "lv": interp_levels(s, lv, eff_base),
        }
        # per-level extras stored on the stat set rows (attack damage multiplier etc.)
        extra = {}
        for src, dst in (("baseMultiplier", "bm"), ("damageEffectiveness", "de"), ("critChance", "crit"),
                         ("attackSpeedMultiplier", "asm"), ("attackTime", "at")):
            col = [num(r.get(src)) if isinstance(r.get(src), (int, float)) else None for _, r in sorted((s.get("levels") or {}).items())]
            if any(v is not None for v in col):
                extra[dst] = col
        if extra:
            ss["x"] = extra
        if s.get("statMap"):
            ss["map"] = convert_stat_map(s["statMap"])
        if s.get("notMinionStat"):
            ss["notMinion"] = list(s["notMinionStat"])
        sets.append(ss)

    out = {"n": e.get("name"), "d": e.get("description"), "lv": levels, "sets": sets}
    if e.get("support"):
        out["sup"] = True
        out["req"] = type_list(e.get("requireSkillTypes"))
        out["add"] = type_list(e.get("addSkillTypes"))
        out["excl"] = type_list(e.get("excludeSkillTypes"))
    if e.get("skillTypes"):
        out["types"] = type_list(e["skillTypes"])
    if e.get("minionSkillTypes"):
        out["mtypes"] = type_list(e["minionSkillTypes"])
    if e.get("weaponTypes"):
        out["wt"] = sorted(k for k, v in e["weaponTypes"].items() if v is True)
    for src, dst in (("castTime", "ct"), ("isLineage", "lin"), ("isTrigger", "trig"), ("cannotBeSupported", "nosup"),
                     ("ignoreMinionTypes", "ignMin"), ("hidden", "hidden"), ("color", "col")):
        if e.get(src) not in (None, False):
            out[dst] = num(e[src])
    if e.get("gemFamily"):
        out["fam"] = list(e["gemFamily"])
    if e.get("qualityStats"):
        out["qs"] = [[q[0], num(q[1])] for q in e["qualityStats"] if isinstance(q, list)]
    if e.get("minionList"):
        out["minions"] = list(e["minionList"])
    return out


def main():
    if len(sys.argv) > 1:
        src = Path(sys.argv[1])
    else:
        src = ROOT / ".cache" / "pob" / POB_SHA
        fetch_sources(src)

    g_env, _ = load(src, "Data/Global.lua")
    names = skill_type_names(g_env)
    misc_env, _ = load(src, "Data/Misc.lua")
    eff_base = misc_env["data.gameConstants"]["SkillDamageBaseEffectiveness"]
    cc = misc_env["data.characterConstants"]

    _, gems = load(src, "Data/Gems.lua")
    skills = {}
    for f in FILES:
        if f.startswith("Data/Skills/"):
            env, _ = load(src, f)
            for k, v in env.items():
                if k.startswith("skills[") and isinstance(v, dict):
                    skills[k[7:-1]] = v

    out_gems, wanted = {}, set()
    for gid, g in gems.items():
        effs = [g["grantedEffectId"]] + [g[k] for k in ("additionalGrantedEffectId1", "additionalGrantedEffectId2", "additionalGrantedEffectId3") if g.get(k)]
        effs = [e for e in effs if e in skills]
        if not effs:
            continue
        wanted.update(effs)
        tags = sorted(k for k, v in (g.get("tags") or {}).items() if v is True)
        lv1 = (skills[effs[0]].get("levels") or {}).get(1) or {}
        kind = "support" if g.get("gemType") == "Support" else "spirit" if isinstance(lv1, dict) and lv1.get("spiritReservationFlat") else "skill"
        short = gid.rsplit("/", 1)[-1]
        out_gems[short] = {
            "n": g["name"], "kind": kind, "type": g.get("gemType"), "tags": tags, "ts": g.get("tagString"),
            "w": g.get("weaponRequirements"), "req": [num(g.get("reqStr", 0)), num(g.get("reqDex", 0)), num(g.get("reqInt", 0))],
            "tier": num(g.get("Tier", 0)), "max": num(g.get("naturalMaxLevel", 20)), "eff": effs,
        }
        if g.get("gemFamily"):
            out_gems[short]["fam"] = g["gemFamily"]
        if g.get("additionalStatSet1"):
            out_gems[short]["extraSets"] = [g[k] for k in ("additionalStatSet1", "additionalStatSet2", "additionalStatSet3") if g.get(k)]

    effects = {eid: convert_effect(skills[eid], eff_base, names) for eid in sorted(wanted)}
    _, sm = load(src, "Data/SkillStatMap.lua")
    _, quests = load(src, "Data/QuestRewards.lua")

    changes_file = ROOT / "data" / "gem_changes_1_0.json"
    changes = json.loads(changes_file.read_text(encoding="utf-8"))["changes"] if changes_file.exists() else {}
    gem_names = {g["n"] for g in out_gems.values()}
    data = {
        "source": {"repo": POB_REPO, "sha": POB_SHA, "note": "Path of Building (MIT). Game data (c) Grinding Gear Games."},
        "changes": {k: v for k, v in changes.items() if k in gem_names},
        "newIn10": sorted(k for k in changes if k not in gem_names),
        "skillTypes": names,
        "gems": out_gems,
        "effects": effects,
        "statMap": convert_stat_map(sm),
        "quests": plain(quests),
        "constants": {k: num(cc[k]) for k in ("life_per_level", "mana_per_level", "accuracy_rating_per_level", "base_evasion_rating",
                                              "base_critical_hit_damage_bonus", "base_maximum_all_resistances_%")},
    }
    OUT.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    kinds = {}
    for g in out_gems.values():
        kinds[g["kind"]] = kinds.get(g["kind"], 0) + 1
    print(f"gems.json: {len(out_gems)} gems {kinds}, {len(effects)} effects, {OUT.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
