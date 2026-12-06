# Zure txalapartaren soinuak grabatzea

*(English version: [SAMPLES.md](SAMPLES.md) · Versión en castellano: [SAMPLES.es.md](SAMPLES.es.md))*

Makinak benetako txalaparta baten kolpe grabatuak jotzen ditu. Aplikazioak soinu multzo bat
dakar (`0salazar4`), baina askoz hobeto entzuten da zure txalapartarekin.

Modurik errazena aplikazioko **OHOLAK → Grabatu nire txalaparta…** da: jo ohol bakoitza
hamar bat aldiz, leunetik gogorrera, eta aplikazioak kolpeak mozten ditu, erabiltzen ditu eta
zure oholak ezagutzen ikasten du. **Deskargatu (.zip)** aukerak multzo hori karpeta gisa
gordetzen du, berriro kargatu edo editatu ahal izateko.

Gida hau multzo bat eskuz prestatzeko da (adibidez, ohol bakoitzeko hainbat gunerekin, edo
grabazio hobeetatik abiatuta) eta **OHOLAK → Kargatu karpeta…** botoiarekin kargatzeko.

## Zer da soinu multzo bat

Karpeta bat, kolpe bakoitzeko fitxategi batekin, `plankPZL.wav` izenekoa:

| Zifra | Zer den | Balioak |
|---|---|---|
| **P** | ohola | 0–9, nahi duzun ordenan (adib. 0 = baxuena edo hurbilena), baina beti berdina |
| **Z** | gunea (oholaren zein lekutan erortzen den kolpea) | 0–4, oholaren muturretik erdirantz |
| **L** | maila, kolperik leunenetik gogorrenera | 0–9 |

Adibideak: `plank000.wav` 0 ohola da, 0 gunea, kolperik leunena; `plank213.wav` 2 ohola da,
1 gunea, laugarren maila.

- Ez dira gune eta maila guztiak behar. Ohol bakoitzeko gune bat nahikoa da; gune bakoitzeko
  3–5 maila ondo dago. Zenbakiak falta daitezke: gune batek 0, 1 eta 3 mailak baditu, leun,
  ertain eta gogor gisa erabiltzen dira.
- Gune batekin, kolpe guztiek hura erabiltzen dute; birekin, biak berdin; hirurekin, erdikoa
  (Z = 1) da gehien erabiltzen dena (% 65); 4 edo 5 gunerekin, erdikoak dira gehien
  erabiltzen direnak.
- Makinak soinurik ez duen ohol bat nahi badu, soinuak dituen oholik hurbilena erabiltzen du.
- Beste formatu batzuk ere balio dute (`.mp3`, `.ogg`, `.flac`, `.opus`, `.m4a`, `.aac`).
  Kolpe bera bi formatutan badago, WAVa erabiltzen da.
- SuperCollider bertsioarekin (bere "ohol grabagailuarekin") egindako multzoek izen berdinak
  dituzte eta dauden bezala kargatzen dira.
- Karpetako `planks.json` batek (*Deskargatu (.zip)* aukerak idazten du) oholak ezagutzeko
  adibideak gordetzen ditu. Hura gabe, soinuak berak erabiltzen dira adibide gisa.

## Nola erabiltzen ditu aplikazioak fitxategiak

Kolpe bakoitzean makinak gune bat aukeratzen du (goiko pisuekin) eta kolpearen indarrari
dagokion maila, eta indar horri jarraitzen dion bolumenarekin jotzen du. Beraz:

- **maila** bakoitzeko fitxategiek kolpe leun eta gogorren *tinbrea* ematen dute (kolpe leun
  bat ez da kolpe gogor bat bolumen txikiagoan);
- **bolumena** aplikazioak jartzen du. Normalizatu fitxategi bakoitza (gailurra −1 dB
  ingurura), SuperCollider-eko grabagailuak egiten zuen bezala. Desberdintasun naturalak
  gorde nahi badituzu, normalizatu multzo osoa batera, inoiz ez fitxategi bakoitza kopuru
  desberdin batean.

## Grabatzea

- **Gela eta mikrofonoa**: gela isil bat, oihartzun gutxikoa, mikrofonoa oholetik 30–60 cm-ra.
  Mugikor batek balio du; mikrofono hobe batek, hobeto. Zure grabagailuak zarata murrizketa edo
  irabazi automatikoa badu, desaktibatu.
- **Makilak**: jotzeko erabiltzen dituzun *makilak*.
- **Formatua**: mono, 44,1 edo 48 kHz, 16 edo 24 biteko WAV. Estereoan grabatzen baduzu,
  bihurtu mono-ra.
- **Gune bakoitzeko**: jo leku bera hainbat aldiz, oso leunetik oso gogorrera, kolpe bakoitza
  guztiz itzaltzen utzita hurrengoaren aurretik (1–2 s kolpeen artean). Grabatu behar
  dituzunak baino kolpe batzuk gehiago eta gorde garbienak.
- Mantendu irabazi bera multzo osorako eta egiaztatu kolperik gogorrenek ez dutela saturatzen.

## Kolpeak moztea

Edozein audio-editorek balio du.

1. Ireki gune baten grabazioa.
2. Kolpe bakoitzean, hautatu **erasoaren aurreko milisegundo batzuetatik** (2–5 ms; ez moztu
   erasoa) soinua itzali den arte (normalean 0,3–1 s).
3. Jarri fade-out labur bat (20–50 ms) amaieran, klikik egin ez dezan. **Ez** jarri fade-in-ik.
4. Normalizatu −1 dB-ra.
5. Esportatu WAV gisa izen egokiarekin. (Editore askok kolpeak hauteman, markatu eta
   bakoitza fitxategi bereizi batean esporta ditzakete aldi berean; gero aldatu izenak.)

Erasoaren aurreko isiluneak ez du denboran eraginik (aplikazioak erasoa bilatzen du eta bere
lekuan jartzen du), baina lekua hartzen du; isats luzeek makinaren esaldiak lausotzen dituzte.

## Kargatu eta egiaztatu

1. Jarri fitxategi guztiak karpeta batean (azpikarpetak ere irakurtzen dira).
2. Aplikazioan: **OHOLAK → Kargatu karpeta…** eta aukeratu karpeta. Txartelak zenbat ohol eta
   soinu aurkitu dituen erakusten du.
3. Abiarazi txalapartari birtuala edo jo: makinak zure soinuekin erantzuten du jada.

Oraingoz, karpeta batetik kargatutako multzoa ez da gogoratzen orria berriz kargatzean
(aplikazioan grabatutakoa bai); saioek (4. urratsa) gordeko dute.

## Fitxategi txikiagoak weberako

Deskargatuko den multzo baterako (adibidez, webeko multzo lehenetsia), egin MP3 kopia bat,
tamainaren laurden bat gutxi gorabehera, eta gorde WAVak jatorrizko gisa:

```bash
cd web/sounds && sh make-mp3.sh multzoarenizena     # → multzoarenizena-mp3/ index.json-ekin
```
