# Unipi product ids and board codes

Which boards each Unipi controller has, for `autogen` ([14 §4](../design/kapsle/14-Onboard-driver.md)).

Source: [`evok-autogen.py`](https://github.com/UnipiTechnology/evok-unipi-data/blob/957f96afbdaa9fd8f1473da889fb25d53c043fca/evok-autogen.py) in `evok-unipi-data`, commit `957f96a`. All tables below are copied from it **[V]**.

## Family codes

The low byte of `UNIPI_PRODUCT_ID`:

| Code | Family |
|---|---|
| 1 | UNIPI1 |
| 2 | Gate |
| 3 | Neuron |
| 6 | Edge |
| 7 | Patron |
| 15 | Iris |

[13](13-config-and-hw-definition-format.md) and 14 §4 name family 6 `CM40`; this commit names it `Edge`.

## Product id → board codes

The board codes are in section order: the first is unit 1. Exceptions: on Unipi 1.x the only board is unit 0, on Edge the units are 0 and 1.

| Product id (hex) | Model, as the source comments it | Board codes |
|---|---|---|
| `0103` | S103 | `00` |
| `1103` | S103_E | `00` |
| `1203` | S103_I | `00` |
| `0203` | M103 | `00` `01` |
| `0303` | M203 | `00` `08` |
| `0403` | M303 | `00` `0A` |
| `0503` | M523 | `00` `13` |
| `0603` | L203 | `00` `08` `08` |
| `0703` | L403 | `00` `07` `07` |
| `0803` | L523 | `00` `13` `08` |
| `0903` | L533 | `00` `13` `13` |
| `0a03` | S103_G | `00` |
| `0b03` | M403 | `00` `07` |
| `0c03` | M503 | `00` `0F` |
| `0e03` | L303 | `00` `0A` `0A` |
| `0f03` | L503 | `00` `0F` `09` |
| `1003` | L513 | `00` `0F` `0F` |
| `0107` | S107 | `00` |
| `0707` | S117 | `00` |
| `0a07` | S167 | `00` |
| `0d07` | S167_2 | `00` |
| `0207` | S207 | `01` |
| `0b07` | S227 | `01` |
| `0307` | M207 | `00` `08` |
| `0407` | M527 | `00` `13` |
| `0507` | L207 | `00` `08` `08` |
| `0607` | L527 | `00` `13` `08` |
| `0807` | M267 | `00` `08` |
| `0e07` | M267_2 | `00` `08` |
| `0907` | M567 | `00` `13` |
| `0f07` | M567_2 | `00` `13` |
| `1007` | M537 | `00` `30` |
| `0001` | UNIPI10 | `UNIPI11` |
| `0101` | UNIPI11 | `UNIPI11` |
| `1101` | UNIPI11LITE | `UNIPI11LITE` |
| `0306` | E410 | `L0306` |
| `0406` | E411 | `L0406` |
| `0506` | E412 | `L0506` |
| `0606` | E413 | `L0606` |

`0d03` (M603) is commented out in the source.

## Not two hex digits

`UNIPI11`, `UNIPI11LITE` and `L0306`–`L0606` are not board codes a definition can name today: `identifies.boardCodes` takes two hex digits ([38 §3.1](../design/kapsle/38-Hardware-definitions.md#31-header)).

## Extension cards

Not in the table:

- **UNIPI1**: card `0018` in `CARDS` is an `EMO-R8`; its unit is the card's slot.
- **Iris**: the model comes from `unipiid card_description.<slot>`; its unit is the slot.
