# Torbidità (TUR) lungo la costa riminese: web app

Mappa interattiva dei dati Copernicus Marine L4 (~100 m) di torbidità (TUR, FNU), giugno–settembre 2020–2026,
per i pixel entro **3 km dalla costa** al largo dei comuni della provincia di Rimini
(Bellaria-Igea Marina, Rimini, Riccione, Misano Adriatico, Cattolica).

Cosa mostra:
- per pixel: media, mediana, deviazione standard, n. osservazioni, % di dati mancanti, % di giorni in ciascuna fascia
  (< 4, 4–25, 25–50, ≥ 50 FNU), distanza dalla costa;
- per periodo: tutti gli anni o un anno, tutti i mesi o un mese, oppure una **settimana** (lunedì–domenica) di un anno;
- clic su un pixel: serie storica con le fasce di torbidità, le date del periodo scelto evidenziate, riepilogo per anno e
  per mese;
- grafici della fascia entro 100 m dalla costa: % mancanti per anno e per anno × mese, fasce per anno e per anno × mese, profilo con la distanza
  dalla costa, copertura giornaliera.

## Struttura
```
docs/            sito statico pubblicato da GitHub Pages (Leaflet e Chart.js da CDN)
  data/          dati generati (meta.json, stats/*.bin, series/*.bin, comuni_rn.geojson)
python/          script che generano docs/data/
work/            file intermedi (non versionati: tur.parquet ~95 MB, shapefile)
```

## Rigenerare i dati
Dalla cartella `Interpolazione TUR` (serve Python con pandas e pyarrow, e R con sf):

```powershell
python -I webapp_tur/python/01_extract_tur.py data/rimini_June_September.csv webapp_tur/work/tur.parquet
```
```powershell
python -I -c "import pandas as pd; d=pd.read_parquet('webapp_tur/work/tur.parquet'); d.groupby(['pixel_col','pixel_row'],as_index=False)[['longitude','latitude']].first().to_csv('webapp_tur/work/pixels_all.csv',index=False)"
```
```powershell
& "C:\Program Files\R\R-4.4.2\bin\Rscript.exe" webapp_tur/python/02_domain_distance.R "../Comuni2020-ETRS89-UTM32/V_COM_GPG_Ed_2020.shp"
```
```powershell
python -I webapp_tur/python/03_build_data.py
```

1. `01_extract_tur.py`: legge il CSV da 14 GB in streaming e tiene solo `variable == "TUR"` (~1 minuto).
2. `02_domain_distance.R`: comune più vicino (shapefile `V_COM_GPG_Ed_2020`, serve anche il `.dbf`, che è nella cartella
   `Comuni2020-ETRS89-UTM32`), distanza dalla costa in metri (UTM 32N), filtro provincia di Rimini, confine con le Marche,
   massimo 3 km (`max_dist`).
3. `03_build_data.py`: statistiche per pixel e periodo, serie per blocchi di pixel, riepiloghi dell'area.

Note sui dati:
- i dati mancanti nel CSV sono righe assenti; la % di mancanti è calcolata sulle date presenti nel file
  (291 date: circa 40 per estate; il 2026 arriva al 30 agosto);
- valori originali, senza il filtro degli artefatti usato nella ricostruzione INLA.

## Pubblicare su GitHub Pages
1. Crea un repository su GitHub e carica il contenuto di `webapp_tur/` (la cartella `work/` è esclusa da `.gitignore`).
2. Settings → Pages → Source: *Deploy from a branch*, branch `main`, cartella `/docs`.
3. Il sito sarà su `https://<utente>.github.io/<repository>/`.

Prova in locale (la pagina legge i dati con `fetch`, quindi serve un server, non il doppio clic):
```powershell
python -m http.server 8766 --directory webapp_tur/docs
```
poi apri http://localhost:8766.
