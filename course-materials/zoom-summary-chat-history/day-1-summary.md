# Podsumowanie — dzień 1, 2 grudnia 2026

Pierwszy dzień szkolenia JSystems „Claude Code - od zera do zespołu agentów AI”, prowadzonego przez Łukasza Matuszewskiego, połączył konfigurację środowiska z pracą w Claude Code. Omówiliśmy działanie modeli językowych, zarządzanie kontekstem i uprawnieniami agenta oraz porównywanie modeli na przykładach zadań programistycznych.

## Organizacja i dostęp

Szkolenie odbywa się online od 2 do 4 grudnia, w godzinach 09:00-16:00 czasu warszawskiego. Materiały z pierwszego dnia: [strona szkolenia](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/), [slajdy na start](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_01_Start_kursu.html) i [słownik pojęć AI](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/slownik-ai.html).

- **Maszyna wirtualna.** Środowisko kursowe działa na Windows Server 2025. Do połączenia przez RDP służy „Podłączanie pulpitu zdalnego” w Windows, [Windows App na macOS](https://apps.apple.com/us/app/windows-app/id1295203466?mt=12) lub [Remmina na Linuksie](https://remmina.org/). Jeśli sieć firmowa blokuje RDP, alternatywą jest pulpit w przeglądarce. Można też pracować lokalnie, najlepiej z osobną konfiguracją, żeby nie mieszać środowiska szkoleniowego z firmowym.
- **Konto Claude Team.** Rano nie działało przekierowanie poczty, ale zostało naprawione w trakcie zajęć. Na [stronie logowania Claude](https://claude.ai/login) używamy adresu kursowego w domenie devpowers.com. W terminalu logowanie uruchamia `claude auth login`. Można też uruchomić `claude` i wpisać `/login`. Kod z przeglądarki wkleja się do terminala.
- **Pomijanie konektorów.** Na ekranie „Connect your work tools” należy kliknąć szary link „Why connect your tools?”, a następnie „Skip”. Konektory i MCP, w tym Context7, pojawią się w dalszej części kursu.
- **Repozytorium i folder roboczy.** Najpierw tworzymy fork [repozytorium szkoleniowego na GitHubie](https://github.com/LucasMatuszewski/jsystems-claude-code-2026-12), a następnie klonujemy własną kopię: `git clone https://github.com/<USER_NAME>/jsystems-claude-code-2026-12.git`. Na VM docelowy folder to `D:\jsystems-claude-code-2026-12`. Dysk `D:` jest już skonfigurowany jako [Windows Dev Drive](https://learn.microsoft.com/en-us/windows/dev-drive/). W terminalu używaliśmy PowerShell 7.

## Jak działają LLM i agenci

Model językowy generuje odpowiedź, przewidując kolejne tokeny na podstawie kontekstu. Sam model nie sprawdza aktualnych danych w internecie. Pokazało to pytanie o bieżącą cenę akcji NVIDIA: odpowiedź wymaga aktualnego źródła, a płynne brzmienie nie świadczy o poprawności. Omówiliśmy wyszukiwanie i RAG, czyli pobieranie potrzebnych informacji z zewnętrznych źródeł i przekazywanie ich modelowi. W [OpenRouterze](https://openrouter.ai/chat?models=meta-llama/llama-3.1-8b-instruct,qwen/qwen3.7-flash) pokazaliśmy też, jak temperatura wpływa na losowość odpowiedzi. [Slajdy: jak działają LLM i aplikacje agentowe](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_01b_Jak_dzialaja_LLM.html#1).

- **Tokeny i kontekst.** Token nie musi być całym słowem. W [tokenizerze](https://platform.openai.com/tokenizer) porównaliśmy polską i angielską wersję polecenia o teście jednostkowym sumy faktury z przypadkiem pustego koszyka. Ta sama treść po polsku może zużyć więcej tokenów, ale wynik zależy od tekstu i tokenizera. [Slajd o tokenach](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_01b_Jak_dzialaja_LLM.html#6).
- **Co zajmuje miejsce w sesji.** Do kontekstu wchodzą nie tylko wiadomości, ale też instrukcje, dane projektu i opisy dostępnych narzędzi. Długa historia może zwiększać zużycie tokenów, a szczegóły w środku obszernego kontekstu łatwiej przeoczyć. Dlatego warto dostarczać agentowi informacje potrzebne do bieżącego zadania. Pracę wymagającą dużego kontekstu można wydzielić do podagenta, który zwraca głównej sesji wynik zamiast całej historii pracy.
- **Narzędzia i bezpieczeństwo.** MCP (Model Context Protocol) pozwala podłączać narzędzia i źródła danych, ale sam nie ogranicza dostępu do danych ani nie gwarantuje, że pozostaną one w firmie. Przy bazach danych omawialiśmy ograniczanie uprawnień, na przykład do odczytu, i kontrolowanie operacji, które zmieniają dane. W środowiskach z zakazem wysyłania danych poza firmę jedną z opcji jest model uruchamiany na własnej infrastrukturze. Przy pracy z repozytoriami zwróciliśmy uwagę na *prompt injection*: instrukcje ukryte w plikach mogą próbować wpłynąć na działanie agenta. [Zasady bezpieczeństwa Claude Code](https://code.claude.com/docs/en/security).

## Claude Code w praktyce

Na zajęciach widoczna była wersja Claude Code **2.1.334** i model **Claude Opus 5.5** na koncie Claude Team. Polecenie `claude update` sprawdza dostępność aktualizacji i instaluje ją, jeśli jest dostępna.

- `/context` pokazuje wykorzystanie kontekstu. `/compact` skraca historię sesji, a `/compact <customization>` pozwala wskazać, co zachować w podsumowaniu. `/new` rozpoczyna nową sesję, a `/clear` jest jego aliasem.
- `/rewind` pozwala cofnąć rozmowę, zmiany w kodzie albo jedno i drugie. `Ctrl+W` usuwa słowo podczas edycji polecenia, a `Ctrl+C` służył na pokazie do wyjścia z aplikacji.
- `/cd D:` pokazano w Claude Code, a `cd D:` bezpośrednio w PowerShellu. Prefiks `!` uruchamia polecenie powłoki z poziomu Claude Code.
- `/rc` i `/remote-control` uruchamiają Remote Control. Sesja nadal działa na komputerze, na którym ją rozpoczęto, a sterować nią można z karty Code w aplikacji mobilnej Claude lub przez `claude.ai/code` w przeglądarce.
- `claude -p "what model are you?"` pokazuje tryb *headless*, czyli wywołanie z terminala bez wchodzenia do sesji interaktywnej.

Ten sam folder projektu otwieraliśmy w Claude Desktop. Aplikacja graficzna ułatwia pracę bez terminala i ma wbudowaną przeglądarkę. Terminal zużywa mniej zasobów i sprawdza się przy pracy przez SSH lub z wieloma sesjami. Do zarządzania wieloma agentami w terminalu pokazano [Herdr](https://herdr.dev/).

**Agent harness** to warstwa sterująca pracą agenta, odrębna od modelu. Przykłady to Claude Agent SDK, Codex SDK i Copilot SDK. W GitHub Copilot w VS Code można wybrać Claude Agent SDK przez „Session Target”. Przy logowaniu do Copilota taka sesja korzysta z limitu subskrypcji Copilota. Claude odczytuje `CLAUDE.md`, a Copilot korzysta z `AGENTS.md` lub `.github/copilot-instructions.md`. Agent Skills to otwarty standard obsługiwany również przez GitHub Copilot w VS Code. W IntelliJ omówiliśmy dwa sposoby integracji: [JetBrains MCP Server](https://www.jetbrains.com/help/idea/mcp-server.html) oraz Agent Client Protocol (ACP).

W części dotyczącej VS Code pokazano `/goal` jako mechanizm typu Autopilot: agent sprawdza, czy osiągnął cel. To inna funkcja niż ocena bezpieczeństwa poleceń: **Auto Mode** w Claude, **Assisted Permissions** w GitHub Copilot i **Approve for me** w OpenAI Codex. Tryby te nie zastępują ograniczenia dostępu do danych i narzędzi.

## Narzędzia i rankingi modeli

W [Arena.ai](https://arena.ai/leaderboard) porównywaliśmy modele na podstawie wyników pojedynków. [Ranking agentów](https://arena.ai/leaderboard/agent) i [ranking programowania WebDev](https://arena.ai/leaderboard/code/webdev) mierzą różne rzeczy: model, który dobrze pisze kod, nie musi równie dobrze radzić sobie z prowadzeniem całego zadania. W porównaniach pojawiły się Claude Opus 5.5, Fable 5.2, Sonnet 5.5, Haiku 5.5 i GPT-6.2 Sol. Przykładem demonstracyjnym była [gra X-Wing 3D](https://01a23714-5bbd-7fec-83fc-17aa1e30333a.arena.site/).

- **Modele do uruchamiania lokalnie.** W [rankingu agentów z filtrem open source](https://arena.ai/leaderboard/agent?license=open-source) omawialiśmy [Qwen 3.8](https://arena.ai/leaderboard/agent/models/qwen3.8-27b-b2pp) i [Inkling-2-Mini](https://arena.ai/leaderboard/agent/models/inkling-2-mini-ez3a). Około 32 GB VRAM lub odpowiednio duża pamięć współdzielona z GPU to punkt odniesienia dla omawianych przykładów, nie uniwersalne minimum dla modeli lokalnych.
- **Jakość, koszt i poziom rozumowania.** [Artificial Analysis](https://artificialanalysis.ai/#intelligence-efficiency-tabs) pozwala porównać te parametry. Wyższy poziom rozumowania nie zawsze daje lepszy wynik, zwłaszcza przy prostym zadaniu. [MAXXBench](https://unlap.ai/maxxbench/) posłużył do omówienia nadmiernego dopasowania modeli do benchmarków. Ranking to punkt wyjścia do testów na własnych zadaniach, nie gotowy wybór modelu.
- **Dostępność usług.** Przy problemach z działaniem narzędzi przydają się [status OpenAI](https://status.openai.com/) i [status Claude](https://status.claude.com/). Dostępność usługi to osobne kryterium od jakości modelu.

## Trendy w AI

W [prezentacji o trendach](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_02_Podstawy_AI.html) omówiliśmy *dark factory*, czyli podejście do daleko idącej automatyzacji wytwarzania oprogramowania. Na slajdach pojawiły się [przykład 6700 commitów dziennie](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_02_Podstawy_AI.html#13) oraz [cel kierunkowy „North Star”: 1 inżynier, 1 miesiąc, 1 mln linii kodu](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_02_Podstawy_AI.html#14). Były to przykłady skali i ambicji automatyzacji, nie cele do osiągnięcia na kursie.

Rozmawialiśmy też o [przyspieszaniu rozwoju modeli i modelach używanych wewnętrznie przez ich twórców](https://devpowers.com/szkolenia/jsystems/claude-code-2026-12/Prezentacja_02_Podstawy_AI.html#30). Do tego tematu wracają [ocena METR dotycząca przyspieszania prac badawczo-rozwojowych](https://metr.org/blog/2026-11-05-anthropic-ai-rd-acceleration-assessment/#benchmark-scores-aeci) i [materiał OpenAI o perplexity i inteligencji](https://openai.com/index/perplexity-and-intelligence/).

## Co zapowiedziano na dzień 2

3 grudnia rozpoczniemy budowę aplikacji z frontendem i backendem: asystenta dla serwisu elektroniki, który ma wspierać obsługę klientów, przyjmowanie reklamacji i ocenę stanu urządzeń. W planie są dalsza konfiguracja agentów i ich umiejętności oraz demonstracja budowy autonomicznego procesu.
