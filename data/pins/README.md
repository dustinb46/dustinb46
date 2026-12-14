# Pin corrections

`wi-census-pins.csv` puts Wisconsin licensed plants on their real street
address. Many of these plants had a pin on their mailing town's centre, or
in a town or county with the same name somewhere else in the state (the
Monroe plants sat in Monroe County, about 170 km away).

- Addresses: Wisconsin DATCP "Public Dairy Plant License Holders" list
  (`data/datcp/wi-licensed-plants.csv`).
- Coordinates: U.S. Census Bureau Geocoder, batch address match,
  benchmark `Public_AR_Current`, run 2026-12-14. `match` is the Census
  match type (`Exact` or `Non_Exact`); `matched_address` is the address
  Census matched.
- Only rows whose old pin sat more than 1 km from the Census point are
  listed (252 of the 341 addresses Census matched; one more was dropped because Census put it in a different town and zip). The 47 addresses Census
  could not match keep their old pin.

`scripts/apply-pin-corrections.js` applies the file on every start
(`npm start` runs it in prestart). It sets the pin on the listed code and
on its USDA twin (`USDA-<code>`), and marks the row `pin_source =
'census-address'` so the map prefers that pin for the whole site.
