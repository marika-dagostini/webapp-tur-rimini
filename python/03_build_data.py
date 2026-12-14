"""
03_build_data.py - prepara i dati della web app (webapp_tur/docs/data/)

Input : webapp_tur/work/tur.parquet          (01_extract_tur.py)
        webapp_tur/work/pixels_domain.csv    (02_domain_distance.R)
        webapp_tur/work/comuni_rn.geojson    (02_domain_distance.R)
Output: docs/data/meta.json        griglia, pixel (comune, distanza), date, riepiloghi
        docs/data/stats/<anno>_<mese>.bin   statistiche per pixel e periodo (Uint16)
        docs/data/stats/<anno>_w<sett>.bin  idem per settimana ISO (lunedì-domenica) di un anno
        docs/data/series/b<k>.bin           serie giornaliere per blocchi di pixel (Uint16)
        docs/data/comuni_rn.geojson

Codifiche (Uint16, little endian, 65535 = mancante):
  valori TUR (media, mediana, sd):  code = round((ln v + 6) * 3000)  ->  v = exp(code/3000 - 6)
  percentuali:                      code = round(pct * 100)          (0..10000)
  conteggi:                         intero
Ogni file stats contiene, nell'ordine, NSTAT blocchi lunghi n_pixel:
  mean, median, sd, n_obs, pct_missing, pct_lt4, pct_4_25, pct_25_50, pct_ge50
La % di mancanti è calcolata sulle date presenti nel file (giorni con almeno un pixel
TUR valido): nel CSV i dati mancanti sono righe assenti.
"""
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "work"
SITE = ROOT / "docs" / "data"
for sub in ("stats", "series"):
    p = SITE / sub
    if p.exists():
        shutil.rmtree(p)
    p.mkdir(parents=True)

NA = 65535
CLASSES = [(0, 4), (4, 25), (25, 50), (50, np.inf)]   # FNU
STATS = ["mean", "median", "sd", "n", "missing", "lt4", "c4_25", "c25_50", "ge50"]
BLOCK = 32                                             # blocchi 32 x 32 pixel per le serie


def enc_tur(v):
    v = np.asarray(v, dtype=float)
    out = np.full(v.shape, NA, dtype=np.uint16)
    ok = np.isfinite(v) & (v > 0)
    out[ok] = np.clip(np.round((np.log(v[ok]) + 6) * 3000), 0, NA - 1)
    return out


def enc_pct(v):
    v = np.asarray(v, dtype=float)
    out = np.full(v.shape, NA, dtype=np.uint16)
    ok = np.isfinite(v)
    out[ok] = np.round(v[ok] * 100)
    return out


# ------------------------------------------------------------------ pixel del dominio
pix = pd.read_csv(WORK / "pixels_domain.csv")
pix["block"] = ((pix.pixel_row - 1) // BLOCK) * 1000 + (pix.pixel_col - 1) // BLOCK
pix = pix.sort_values(["block", "pixel_row", "pixel_col"]).reset_index(drop=True)
pix["idx"] = np.arange(len(pix))
N = len(pix)

d = pd.read_parquet(WORK / "tur.parquet", columns=["pixel_col", "pixel_row", "date", "value"])
d = d.merge(pix[["pixel_col", "pixel_row", "idx"]], on=["pixel_col", "pixel_row"], how="inner")
d["date"] = pd.to_datetime(d["date"])
d["year"] = d.date.dt.year.astype(int)
d["month"] = d.date.dt.month.astype(int)
print("osservazioni nel dominio:", len(d), " pixel:", N)

# date di riferimento: tutte quelle presenti nel file (anche fuori dominio)
all_dates = pd.to_datetime(pd.read_parquet(WORK / "tur.parquet", columns=["date"])["date"].unique())
dates = pd.DatetimeIndex(sorted(all_dates))
dates_df = pd.DataFrame({"date": dates, "year": dates.year, "month": dates.month,
                         "week": dates.isocalendar().week.values.astype(int)})
years = sorted(dates_df.year.unique().tolist())
months = [6, 7, 8, 9]
di = {t: i for i, t in enumerate(dates)}
d["t"] = d["date"].map(di)
d["week"] = dates_df["week"].values[d["t"].values]

# ------------------------------------------------------------------ statistiche per periodo
cls_edges = [c[0] for c in CLASSES[1:]]
d["cls"] = np.searchsorted(cls_edges, d["value"].values, side="right")   # 0..3
d["logv"] = np.log(d["value"].astype(float))

periods = []
for y in ["all"] + years:
    for m in ["all"] + months:
        sel = dates_df
        if y != "all":
            sel = sel[sel.year == y]
        if m != "all":
            sel = sel[sel.month == m]
        if len(sel):
            periods.append((y, m, "all", len(sel)))
# settimane ISO di ciascun anno (solo quelle con almeno una data nel file)
for y in years:
    for w, sel in dates_df[dates_df.year == y].groupby("week"):
        periods.append((y, "all", int(w), len(sel)))

for y, m, w, nd in periods:
    g = d
    if y != "all":
        g = g[g.year == y]
    if m != "all":
        g = g[g.month == m]
    if w != "all":
        g = g[g.week == w]
    grp = g.groupby("idx")["value"]
    mean = grp.mean().reindex(range(N))
    med = grp.median().reindex(range(N))
    sd = grp.std(ddof=1).reindex(range(N))
    n = grp.size().reindex(range(N)).fillna(0).astype(int)
    miss = 100 * (1 - n / nd)
    cl = pd.crosstab(g["idx"], g["cls"]).reindex(index=range(N), columns=range(4)).fillna(0)
    shares = 100 * cl.div(n.replace(0, np.nan), axis=0)
    arrs = [enc_tur(mean), enc_tur(med), enc_tur(sd),
            np.minimum(n.values, NA - 1).astype(np.uint16), enc_pct(miss)] + \
           [enc_pct(shares[k]) for k in range(4)]
    key = f"{y}_{m}" if w == "all" else f"{y}_w{w:02d}"
    np.concatenate(arrs).astype("<u2").tofile(SITE / "stats" / f"{key}.bin")
print("periodi:", len(periods))

# ------------------------------------------------------------------ serie per blocchi
T = len(dates)
blocks = []
for b, gb in pix.groupby("block", sort=True):
    i0, i1 = int(gb.idx.min()), int(gb.idx.max()) + 1
    mat = np.zeros((i1 - i0, T), dtype=np.uint16)          # 0 = mancante
    sub = d[(d.idx >= i0) & (d.idx < i1)]
    code = np.clip(np.round((sub["logv"].values + 6) * 3000), 1, NA - 1).astype(np.uint16)
    mat[sub.idx.values - i0, sub.t.values] = code
    mat.astype("<u2").tofile(SITE / "series" / f"b{b}.bin")
    blocks.append({"id": int(b), "start": i0, "n": i1 - i0})

# ------------------------------------------------------------------ riepiloghi dell'area
# solo i pixel costieri: centro entro COAST_MAX m dalla costa (comprende i pochi con distanza negativa)
COAST_MAX = 100
coast_idx = pix.loc[pix.dist_coast <= COAST_MAX, "idx"].values
dc = d[d.idx.isin(coast_idx)]
Nc = len(coast_idx)
print("pixel costieri per i riepiloghi:", Nc)
tot_cells = lambda nd: Nc * nd   # noqa: E731
summ_year, summ_ym = [], []
for y in years:
    gy = dc[dc.year == y]
    nd = int((dates_df.year == y).sum())
    cl = gy["cls"].value_counts(normalize=True).reindex(range(4)).fillna(0) * 100
    summ_year.append({"year": y, "n_dates": nd, "n_obs": int(len(gy)),
                      "missing": round(100 * (1 - len(gy) / tot_cells(nd)), 2),
                      "classes": [round(x, 2) for x in cl.tolist()],
                      "median": round(float(gy.value.median()), 3) if len(gy) else None})
    for m in months:
        nd = int(((dates_df.year == y) & (dates_df.month == m)).sum())
        gm = gy[gy.month == m]
        if nd == 0:
            summ_ym.append({"year": y, "month": m, "n_dates": 0, "n_obs": 0, "missing": None,
                            "classes": None, "median": None})
            continue
        cl = gm["cls"].value_counts(normalize=True).reindex(range(4)).fillna(0) * 100
        summ_ym.append({"year": y, "month": m, "n_dates": nd, "n_obs": int(len(gm)),
                        "missing": round(100 * (1 - len(gm) / tot_cells(nd)), 2),
                        "classes": [round(x, 2) for x in cl.tolist()] if len(gm) else None,
                        "median": round(float(gm.value.median()), 3) if len(gm) else None})

# copertura giornaliera dell'area (quota di pixel osservati per data)
daily = dc.groupby("t").size().reindex(range(T)).fillna(0) / Nc * 100
daily_med = dc.groupby("t")["value"].median().reindex(range(T))

# ------------------------------------------------------------------ griglia e meta
col0, row0 = int(pix.pixel_col.min()), int(pix.pixel_row.min())
col1, row1 = int(pix.pixel_col.max()), int(pix.pixel_row.max())
ref = pix.iloc[0]
dlon, dlat = 1 / 756, 1 / 1080
lon_c0 = float(ref.longitude - (ref.pixel_col - col0) * dlon)    # centro della colonna col0
lat_r0 = float(ref.latitude - (ref.pixel_row - row0) * dlat)     # centro della riga row0
comuni = sorted(pix.comune.unique().tolist())


def period_meta(y, m, w, nd):
    out = {"y": str(y), "m": str(m), "w": str(w), "n_dates": int(nd)}
    if w != "all":
        mon = pd.Timestamp.fromisocalendar(int(y), int(w), 1)
        out["start"], out["end"] = mon.strftime("%Y-%m-%d"), (mon + pd.Timedelta(days=6)).strftime("%Y-%m-%d")
    return out


meta = {
    "grid": {"col0": col0, "row0": row0, "ncol": col1 - col0 + 1, "nrow": row1 - row0 + 1,
             "lon0": round(lon_c0, 9), "lat0": round(lat_r0, 9), "dlon": dlon, "dlat": dlat},
    "n_pixels": N,
    "pixels": {
        "col": pix.pixel_col.astype(int).tolist(),
        "row": pix.pixel_row.astype(int).tolist(),
        "dist": pix.dist_coast.round(0).astype(int).tolist(),
        "u_km": pix.u_km.round(2).tolist(),
        "comune": [comuni.index(c) for c in pix.comune],
    },
    "comuni": comuni,
    "dates": [t.strftime("%Y-%m-%d") for t in dates],
    "years": years, "months": months,
    "periods": [period_meta(y, m, w, nd) for y, m, w, nd in periods],
    "stats": STATS,
    "classes": [[c[0], None if np.isinf(c[1]) else c[1]] for c in CLASSES],
    "blocks": blocks,
    "summary_year": summ_year,
    "summary_year_month": summ_ym,
    "daily_coverage": [round(float(x), 2) for x in daily],
    "daily_median": [None if not np.isfinite(x) else round(float(x), 3) for x in daily_med],
    "n_obs": int(len(d)),
    "summary_coast_max": COAST_MAX,
    "summary_n_pixels": int(Nc),
    "summary_n_obs": int(len(dc)),
    "date_range": [dates[0].strftime("%Y-%m-%d"), dates[-1].strftime("%Y-%m-%d")],
}
with open(SITE / "meta.json", "w", encoding="utf-8") as fh:
    json.dump(meta, fh, separators=(",", ":"), ensure_ascii=False)
shutil.copy(WORK / "comuni_rn.geojson", SITE / "comuni_rn.geojson")

size = lambda p: sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) / 1e6  # noqa: E731
print(f"meta.json {(SITE / 'meta.json').stat().st_size / 1e6:.2f} MB, stats {size(SITE / 'stats'):.1f} MB, "
      f"series {size(SITE / 'series'):.1f} MB ({len(blocks)} blocchi), date {T}")
print(pd.DataFrame(summ_year)[["year", "n_dates", "n_obs", "missing", "median"]])
sys.exit(0)
