# List of places

`places.bin.gz` holds the names of some 236,000 places with their coordinates. It is made from data of [GeoNames](https://www.geonames.org), under the [Creative Commons Attribution 4.0 License](https://creativecommons.org/licenses/by/4.0/). Changed: a selection, only the German and English names, districts carry the name of their city.

To renew it, get the three files named in `cmd/place-list/main.go` and run in `backend/cmd`:

```bash
go run ./place-list -from <folder with the three files>
```

The same files always make the same list. A new language needs an entry in `Languages` (`places.go`) and its rules in `townName`.
