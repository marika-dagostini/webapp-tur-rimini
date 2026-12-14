"""
01_extract_tur.py - estrae dal CSV Copernicus (14 GB) le sole righe variable == "TUR"
e le salva in Parquet (lettura in streaming con pyarrow, poche colonne).

Uso: python -I webapp_tur/python/01_extract_tur.py data/rimini_June_September.csv webapp_tur/work/tur.parquet
"""
import sys
import time
from pathlib import Path

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv as pacsv
import pyarrow.parquet as pq

src, dst = Path(sys.argv[1]), Path(sys.argv[2])
dst.parent.mkdir(parents=True, exist_ok=True)

cols = ["pixel_col", "pixel_row", "longitude", "latitude", "date", "variable", "value"]
types = {"pixel_col": pa.int16(), "pixel_row": pa.int16(), "longitude": pa.float64(),
         "latitude": pa.float64(), "date": pa.string(), "variable": pa.string(), "value": pa.float32()}
reader = pacsv.open_csv(
    src,
    read_options=pacsv.ReadOptions(block_size=256 << 20),
    convert_options=pacsv.ConvertOptions(include_columns=cols, column_types=types),
)
schema = pa.schema([("pixel_col", pa.int16()), ("pixel_row", pa.int16()), ("longitude", pa.float64()),
                    ("latitude", pa.float64()), ("date", pa.date32()), ("value", pa.float32())])
writer = pq.ParquetWriter(dst, schema, compression="zstd")
t0, n_all, n_tur, variables = time.time(), 0, 0, set()
for batch in reader:
    n_all += batch.num_rows
    variables.update(pc.unique(batch["variable"]).to_pylist())
    b = batch.filter(pc.equal(batch["variable"], "TUR"))
    if b.num_rows:
        t = pa.table({"pixel_col": b["pixel_col"], "pixel_row": b["pixel_row"],
                      "longitude": b["longitude"], "latitude": b["latitude"],
                      "date": pc.cast(pc.strptime(b["date"], "%Y-%m-%d", "s"), pa.date32()),
                      "value": b["value"]})
        writer.write_table(t, row_group_size=2_000_000)
        n_tur += b.num_rows
    print(f"{n_all/1e6:7.1f} M righe lette, {n_tur/1e6:6.1f} M TUR, {time.time()-t0:5.0f} s", flush=True)
writer.close()
print("variabili nel file:", sorted(variables))
print("fatto:", n_tur, "righe TUR su", n_all)
