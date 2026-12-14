# =============================================================================
# 02_domain_distance.R - dominio "al largo della provincia di Rimini" e distanza dalla costa
# -----------------------------------------------------------------------------
# Input : webapp_tur/work/pixels_all.csv   (pixel_col, pixel_row, longitude, latitude)
#         V_COM_GPG_Ed_2020.shp            (comuni Emilia-Romagna, ETRS89 / UTM 32N)
# Output: webapp_tur/work/pixels_domain.csv
#
# - comune = comune dello shapefile più vicino al centro del pixel
# - si tengono i pixel il cui comune più vicino è in provincia di Rimini (ISTAT 099...)
# - lo shapefile non contiene le Marche: i pixel al largo di Gabicce risulterebbero
#   "più vicini a Cattolica". Si escludono quelli oltre il confine regionale, cioè con
#   coordinata lungo costa maggiore del punto più a sud-est di Cattolica
# - dist_coast (m) = distanza dal centro del pixel alla terraferma (unione dei comuni),
#   negativa se il centro cade dentro i poligoni (linea di riva dello shapefile e maschera
#   del satellite differiscono di qualche decina di metri). Esclusi i pixel più di 150 m
#   dentro la terraferma (darsene, canali).
# - si tengono solo i pixel entro max_dist = 3 km dalla costa.
# =============================================================================
suppressPackageStartupMessages(library(sf))
args = commandArgs(trailingOnly = TRUE)
shp  = if (length(args) >= 1) args[1] else "webapp_tur/work/shp/V_COM_GPG_Ed_2020.shp"
max_dist = 3000   # m: si tengono solo i pixel entro 3 km dalla costa

com = st_read(shp, quiet = TRUE)[, c("NOME_C", "ISTAT")]
com = st_make_valid(com)
pix = read.csv("webapp_tur/work/pixels_all.csv")
p = st_transform(st_as_sf(pix, coords = c("longitude", "latitude"), crs = 4326), st_crs(com))

# area di lavoro: comuni entro 30 km dal riquadro del prodotto
bb = st_as_sfc(st_bbox(p)); com = com[lengths(st_intersects(com, st_buffer(bb, 30000))) > 0, ]

near = st_nearest_feature(p, com)
pix$comune = com$NOME_C[near]
pix$istat  = com$ISTAT[near]

land  = st_union(com)
coast = st_cast(st_boundary(land), "MULTILINESTRING")
inside = lengths(st_intersects(p, land)) > 0
d = as.numeric(st_distance(p, coast)[, 1])
pix$dist_coast = round(ifelse(inside, -d, d), 1)

# confine con le Marche: asse lungo costa da Bellaria a Cattolica
cen = st_coordinates(st_centroid(com[com$NOME_C %in% c("BELLARIA-IGEA MARINA", "CATTOLICA"), ]))
rownames(cen) = com$NOME_C[com$NOME_C %in% c("BELLARIA-IGEA MARINA", "CATTOLICA")]
ax = cen["CATTOLICA", ] - cen["BELLARIA-IGEA MARINA", ]; ax = ax / sqrt(sum(ax^2))
vc = st_coordinates(com[com$NOME_C == "CATTOLICA", ])[, 1:2]
u_border = max(vc %*% ax)
xy = st_coordinates(p)
pix$u_km = round((xy %*% ax - u_border) / 1000, 3)   # 0 = confine RN/Marche, negativo verso nord

pix$keep = substr(pix$istat, 1, 3) == "099" & pix$u_km <= 0 & pix$dist_coast > -150 & pix$dist_coast <= max_dist
cat("pixel totali:", nrow(pix), " nel dominio:", sum(pix$keep), "\n")
print(table(pix$comune[pix$keep]))
cat("dentro i poligoni (dist < 0):", sum(pix$keep & pix$dist_coast < 0), "\n")
write.csv(pix[pix$keep, c("pixel_col", "pixel_row", "longitude", "latitude", "comune", "dist_coast", "u_km")],
          "webapp_tur/work/pixels_domain.csv", row.names = FALSE)

# contorno dei comuni della provincia per la mappa (semplificato, WGS84)
rn = com[substr(com$ISTAT, 1, 3) == "099", ]
rn = st_transform(st_simplify(rn, dTolerance = 15), 4326)
st_write(rn, "webapp_tur/work/comuni_rn.geojson", delete_dsn = TRUE, quiet = TRUE,
         layer_options = c("COORDINATE_PRECISION=5"))
