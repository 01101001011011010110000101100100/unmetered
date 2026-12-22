# Dictionaries

`us.bin` and `gb.bin` are made from the American and British dictionaries of [Misaki](https://github.com/hexgrad/misaki) (Apache License 2.0, Copyright hexgrad). Changes: the "gold" and "silver" lists are merged into one, words that only the American lists have are converted to British sounds, and rules that guess the sounds of unknown words are learned from them.

Make them again with the four files from Misaki's `misaki/data` folder:

```
cargo run --release -p unmetered-pronounce --example build_data -- <folder with us_gold.json, us_silver.json, gb_gold.json, gb_silver.json>
```
