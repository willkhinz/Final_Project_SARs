#!/usr/bin/env python3
"""Bake the Explore "Sample locations" view's 10 km block layer from the ML team's E1 result file.

Input:  sar-world/data/sanjiang/ml/E1_raw_doy.json (from the team Drive, sha256 2dc23137...5d8f): the headline model's
        (LightGBM, day-of-year, full labels) out-of-fold confusion counts per 10 km evaluation block.
Output: sar-world/data/sanjiang/ml/E1_blocks.geojson, one polygon per evaluation block with
          agree      share of the block's evaluated pixels where the model's class matches the 2017-2019 map
          rice_ref   share of those pixels the 2017-2019 map calls rice
          n          evaluated pixels in the block
The grid is the export's (region_manifest.json): EPSG:32653, 20 m pixels, 5000 x 5000, top-left corner (308140, 5362480).
Block id = (row // 500) * 10 + col // 500, checked against the block of all six exported sample locations. Each block's four
counts are [TP, FP, FN, TN] with rice as the positive class: summed over the blocks they reproduce the file's precision
(0.9698), recall (0.8368) and overall agreement (0.8694) exactly.
"""

import json, os
from pyproj import Transformer

HERE = os.path.dirname(os.path.abspath(__file__))
ML = os.path.join(HERE, '..', 'sar-world', 'data', 'sanjiang', 'ml')
X0, Y0, BLK = 308140.0, 5362480.0, 10000.0
to_ll = Transformer.from_crs('EPSG:32653', 'EPSG:4326', always_xy=True)

e1 = json.load(open(os.path.join(ML, 'E1_raw_doy.json')))
feats = []
for bid, c in sorted(e1['per_block'].items(), key=lambda kv: int(kv[0])):
    b = int(bid); br, bc = divmod(b, 10); n = sum(c)
    x0, y0 = X0 + bc * BLK, Y0 - br * BLK
    ring = [to_ll.transform(x, y) for x, y in ((x0, y0), (x0 + BLK, y0), (x0 + BLK, y0 - BLK), (x0, y0 - BLK), (x0, y0))]
    feats.append({'type': 'Feature', 'id': b, 'properties': {
        'block': b, 'n': int(n), 'agree': round((c[0] + c[3]) / n, 4),
        'rice_ref': round((c[0] + c[2]) / n, 4), 'rice_model': round((c[0] + c[1]) / n, 4)},
        'geometry': {'type': 'Polygon', 'coordinates': [[[round(lo, 6), round(la, 6)] for lo, la in ring]]}})
json.dump({'type': 'FeatureCollection', 'source': 'E1_raw_doy.json per_block (LightGBM raw_doy, full labels, 5-fold block CV, out-of-fold)',
           'features': feats}, open(os.path.join(ML, 'E1_blocks.geojson'), 'w'), separators=(',', ':'))
print(len(feats), 'blocks; agreement', min(f['properties']['agree'] for f in feats), 'to', max(f['properties']['agree'] for f in feats))
print('pooled agreement', round(sum(c[0] + c[3] for c in e1['per_block'].values()) / sum(sum(c) for c in e1['per_block'].values()), 4), 'vs oa', e1['oa'])
