# Napoleonic Hex General

Ett turordningsbaserat napoleonskt fältslag på hexkarta – mot datorn eller mot en vän vid samma skärm – som spelas direkt i webbläsaren. Version 0.41.

**Spela:** https://itggot-emil-willbas.github.io/nap1800/ (fungerar även i mobilen), eller öppna `index.html` i en webbläsare.

**Utveckla regler:** starta `python3 dev_server.py` och öppna http://localhost:8765. Under **📜 Regelverket** finns alla regelvärden som tabeller. Ändringar gäller direkt i slaget som pågår, och knappen *Spara & pusha till GitHub* skriver `js/rules.js`, committar den och pushar. Servern lyssnar bara lokalt och rör ingen annan fil.

- Helskärm i webbläsaren, och på iPhone som app via Dela → "Lägg till på hemskärmen"
- Arméer i valfria färger eller som länder (Frankrike, Storbritannien, Preussen, Ryssland, Österrike, Spanien, Portugal, Sverige, Bayern, Polen) med flaggor vid kartan
- Startskärm: snabbstart, verklig plats, anpassat slag, sexton historiska slag (bl.a. Marengo, Austerlitz, Jena, Wagram, Borodino, Leipzig, Ligny och Waterloo) i tre storlekar, med ländernas färger och flaggor och en kort genomgång av grunderna
- Spela mot datorn eller två spelare på samma skärm, och välj arméernas färger
- Före slaget kan kartan ändras (terräng, vatten, broar, medaljmål) och förband läggas till eller tas bort fritt
- Infanteri kan bilda fyrkant: skydd från alla håll och svårt för kavalleri, men svagare anfall. Att bilda eller bryta den tar förbandets drag
- Ångra flyttar och vridningar fram till nästa anfall
- Ett förband som går in i skog eller by får inte strida samma drag
- Skärmytslare: lätt infanteri med låg styrka, lång räckvidd, god rörlighet och extra skydd i skog
- Ny slumpad, osymmetrisk karta varje slag (skog, kullar, byar, floder med broar). Sidan som gynnas av terrängen får färre trupper
- Större kartor och valfritt antal infanteri, kavalleri och artilleri
- Förbanden har en riktning: rak front ger bättre anfall, och målet tar mer skada ju längre bakifrån det träffas (framifrån < främre flank < bakre flank < rygg)
- Tydlig anfallsanimation: siktpil, mynningseld, kula och eld på målet
- Eller slåss på en verklig plats: välj ett område på kartan så tolkas vatten, skog, bebyggelse och höjder till ett slagfält, med ort-, vatten- och vägnamn (data från OpenStreetMap och Open-Meteo). Slagfältet kan vridas åt valfritt håll
- Förband med egna grannar står lättare emot reträtt, och artilleri skjuter över trupper och kullar på samma nivå eller lägre
- Ställ upp dina trupper innan slaget börjar
- Infanteri, kavalleri, artilleri och skärmytslare med olika rörelse och räckvidd
- Tärningsstrid med träffar och reträttflaggor
- Först till 6 medaljer: utslagna fiender + hållna medaljmål
- Växla mellan militära symboler och bilder på förbanden
