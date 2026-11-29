# Ekstrakcja grantowa · wyniki z 28 listopada 2026

Porównanie obejmuje 46 pól i 1113 stron Krosna. Na gałęzi `feature/jvp-agentic-workspace` kontrola to `80cab5118`, a wybrany wariant to `ca84ee8c61bc`. Klucz JVP jest roboczy. Jedenaście pól spornych oceniono osobno. Uzgodnione progi pilota to 90% prawidłowo sklasyfikowanych plików, 90% precyzji i 80% pokrycia. Wybrana wersja sklasyfikowała 3/3 pliki, osiągnęła 74,1% precyzji i 90,9% pokrycia głównego.

| Wariant | Precyzja główna | Pokrycie główne | Precyzja 11 niepewnych | Pokrycie 11 niepewnych | Pełny koszt (USD) | Nowy koszt (USD) |
|---|---:|---:|---:|---:|---:|---:|
| Kontrola z gałęzi JVP | 18/30 (60,0%) | 18/22 (81,8%) | 3/9 (33,3%) | 3/8 (37,5%) | 9,2421 | 9,2421 |
| Bardzo ścisła synteza | 8/13 (61,5%) | 8/22 (36,4%) | 3/8 (37,5%) | 3/8 (37,5%) | 8,4857 | 0,2519 |
| Synteza chroniąca kompletne listy | 18/27 (66,7%) | 18/22 (81,8%) | 4/9 (44,4%) | 4/8 (50,0%) | 8,7338 | 0,5000 |
| Istniejące zasoby a decyzje we wniosku | 20/27 (74,1%) | 20/22 (90,9%) | 3/9 (33,3%) | 3/8 (37,5%) | 8,7205 | 0,4867 |
| Krótsze cytaty w odczycie | 18/32 (56,2%) | 18/22 (81,8%) | 4/9 (44,4%) | 4/8 (50,0%) | 7,0252 | 7,0252 |
| Krótsze cytaty i bardzo ścisła synteza | 8/19 (42,1%) | 8/22 (36,4%) | 3/8 (37,5%) | 3/8 (37,5%) | 6,2978 | 0,2844 |
| Krótsze cytaty i rozróżnienie zasobów | 19/28 (67,9%) | 19/22 (86,4%) | 4/9 (44,4%) | 4/8 (50,0%) | 6,5229 | 0,5095 |
| Odczyt relacji i rozróżnienie zasobów | 12/28 (42,9%) | 12/22 (54,5%) | 4/9 (44,4%) | 4/8 (50,0%) | 7,3557 | 7,3557 |

Wariant „Istniejące zasoby a decyzje we wniosku” usunął cztery nieuzasadnione odpowiedzi i odzyskał poprawne częściowe wskazanie sektorów. Szósta zmiana dotyczyła partnerów. Obie wersje wskazywały ten sam cytat, a ocena sędziego zmieniła się po przeformułowaniu odpowiedzi. [Kontrola](baseline-scores.json) · [Wybrany wariant](selected-scores.json) · [Sześć zmienionych pól](changed-fields.json).

## Koszt ekstrakcji w USD

| Materiał | Historyczny przebieg bez trafień cache | Przed zmianą syntezy | Po zmianie |
|---|---:|---:|---:|
| Krosno, trzy dokumenty | 23,3610 | 9,2421 | 8,7205 |
| Harbor Point | 0,0997 | 0,0749 | 0,0749 |
| Kraków | 0,3721 | 0,2287 | 0,2287 |
| Richfield | 0,2860 | 0,1794 | 0,1794 |
| Trzy dokumenty z PR razem | 0,7578 | 0,4830 | 0,4830 |

Wybrany pełny wynik Krosna odpowiada zużyciu 8,7205 USD przy zaobserwowanych trafieniach cache. Test samej zmiany kosztował dodatkowo 0,4867 USD dzięki ponownemu użyciu 314 opłaconych wcześniej odpowiedzi źródłowych. Koszty pojedynczego przebiegu pomijają OCR, zewnętrzną ocenę benchmarku i trzy archiwalne plany wyszukiwania. Między historycznym a najnowszym pomiarem zmieniły się też dostawca i przetwarzanie. Cały program testów ostatecznie kosztował 109,351901605 USD z limitu 110 USD. [Zużycie modelu, koszty i budżet](usage.json).

## Generalizacja

Zwykły odczyt trzech przykładów z PR odzyskał 26/32 fakty i 23/34 wymagane powiązania z rozdziałami. Wszystkie 121 cytatów miało dosłowne źródło, a 34/43 niepuste pola zawierały wyłącznie poprawne twierdzenia. Krótkie dokumenty w tej konfiguracji pomijają syntezę opisową. Odtworzenie dziewięciu identycznych odpowiedzi potwierdziło zgodność wyników przed zmianą i po niej. Dodatkowy test syntezy na opisowych polach zachował 134/135 twierdzeń i wszystkie 26 odzyskanych faktów. Utracono jedno poprawne częściowe twierdzenie o celu projektu w Krakowie. [Wyniki dla każdego dokumentu](golden-evidence.json).

[English prompt for the next agent](AGENT-HANDOFF-EN.md)
