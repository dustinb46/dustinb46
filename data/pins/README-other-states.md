# Street-address pins for states other than Wisconsin

The `<state>-census-pins.csv` files other than `wi-` hold street-address pins
for sites outside Wisconsin. Dustin reviewed and approved them on 2026-12-15;
`scripts/apply-pin-corrections.js` applies them on every start.

Where the addresses come from:
- Pennsylvania Milk Marketing Board, Licensed Dealer List as of 4/23/2024.
- EPA ECHO facility records for dairy product manufacturing (NAICS 3115).

Each address was geocoded with the U.S. Census batch geocoder
(benchmark Public_AR_Current). A pin was kept only when:
- the Census found a match and its town is the listed town (or the map's town);
- the site name and the source name share a distinctive word, not just the
  town, the state or a generic word like "dairy" or "foods";
- the source record isn't a warehouse, office or tech center the map doesn't name;
- the company doesn't have several addresses in town with no clear best one;
- the pin moves at least 250 m from where it sits now.

`old_lat`/`old_lon` keep the pin it replaces, and every applied move is also
logged in the `pin_history` table, so any move can be put back.
