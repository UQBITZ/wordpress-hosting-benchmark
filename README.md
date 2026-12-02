# Benchmark de carregamento WordPress da UQBITZ

[Consultar o relatório público do primeiro ensaio local](https://uqbitz.github.io/wordpress-hosting-benchmark/ensaios/2026-12-01-wordpress-local/)

Este é o medidor que a UQBITZ usa para gravar quatro primeiras visitas à mesma página e comparar seus tempos de carregamento. O código mostra como o Playwright controla o Chromium, quais eventos encerram uma medição e como cada número chega à tela. A UQBITZ produz o ensaio e tem interesse comercial no resultado.

## Confira o exemplo em um comando

Com o Node.js instalado, na raiz do repositório, execute:

```sh
node verificar.mjs exemplos/ensaio-local/registro.json exemplos/ensaio-local/originais
```

O verificador usa somente a biblioteca padrão do Node. Ele lê as visitas individuais, confere a ordem e as pausas, recalcula as medianas e confronta os dados exportados com os bytes dos 22 JSON originais usando SHA-256. O código de saída é 0 para uma sessão completa e consistente, 1 para divergências e 2 para uma sessão incompleta.

**O exemplo é um ensaio local.** Em 1º de dezembro de 2026, das 23h06min09s às 23h07min25s pelo horário de São Paulo, quatro contextos do Chromium abriram a mesma instalação WordPress em `localhost`. Cada linha teve quatro visitas sequenciais válidas. Você pode conferir a tabela usando os dados, sem instalar o Playwright.

| Participante | Mediana recalculada |
| --- | ---: |
| Navegador A | 217,15 ms |
| Navegador B | 218,55 ms |
| Navegador C | 202,60 ms |
| Navegador D | 192,05 ms |

Os quatro rótulos identificam navegadores. O arquivo preserva os valores originais em milissegundos. A interface os apresenta em segundos, com três casas decimais. O exemplo contém os tempos e os nomes dos quadros da captura. Para obter também os JPEGs, faça uma nova gravação. [Dados do exemplo](exemplos/ensaio-local/registro.json)

## Rode a sua própria gravação

Use Bun 1.4.3 e o Chromium instalado pela versão de Playwright fixada no arquivo de dependências (1.59.1).

```sh
bun install --frozen-lockfile
bunx playwright install chromium
bun test
```

Para testar o instrumento com a pequena página de demonstração incluída, abra dois terminais na raiz do repositório. No primeiro, sirva a página local.

```sh
python3 -m http.server 8089 --bind 127.0.0.1 --directory exemplos/pagina-local
```

No segundo, inicie o painel.

```sh
WP_LOCAL_PORTA=8089 bun run episodio
```

Abra [o painel no seu computador](http://127.0.0.1:4392/) e clique em **Iniciar episódio**. Acompanhe as quatro páginas, o tempo total e o contador das 16 visitas. Depois clique em **Baixar registro**. A pasta `out/episodios/episodio-…/` guarda também as visitas individuais, os quadros JPEG e o resumo em HTML. Para gravar a sua própria instalação WordPress local, use a porta dela em `WP_LOCAL_PORTA`. O padrão é 8088. A página HTML de demonstração serve para experimentar a ferramenta e tem conteúdo diferente do WordPress do ensaio arquivado.

## Como o Playwright mede

1. **Tomada simultânea.** Um único Chromium abre quatro contextos isolados de 1366 × 768. O código aguarda os quatro ficarem prontos, libera a navegação e registra imagens e eventos de cada página. As quatro visitas compartilham o computador e a conexão. [Código da captura](estudio/capturar-visual.ts)
2. **Tempo mostrado em verde.** O instrumento espera o evento `load` e dois segundos sem requisições em andamento. Calcula o maior entre `loadEventEnd`, o final da resposta HTML e o final das respostas dos recursos observados, descontando o início da navegação. Os dois segundos de observação ficam fora do valor. Uma página pode exibir seu conteúdo principal antes desse instante. [Medição no Chromium](medicao/visita-repetida.ts)
3. **Quatro rodadas sequenciais.** Cada participante recebe uma visita em cada rodada, num contexto novo. Cada um ocupa uma vez cada posição de largada. O programa espera pelo menos dois segundos entre visitas. A tomada simultânea tem sua própria linha no painel e fica fora dessas 16 observações. [Execução do episódio](estudio/episodio.ts)
4. **Mediana e diferença.** Para cada participante, ordenamos os quatro tempos válidos e tiramos a média dos dois centrais. A redução de tempo da referência A em relação a B é `100 × (mediana B − mediana A) / mediana B`. A tabela apresenta o percentual quando há quatro pares válidos. Falhas e lacunas ficam registradas. [Cálculo da tabela](estudio/episodio-resultado.ts) · [Verificador independente](verificar.mjs)

## Como ligar um número ao ensaio que o produziu

O SHA-256 permite conferir se um arquivo é idêntico ao exemplar publicado. Um número pode ser recalculado com esses arquivos. Para verificar a **origem** de uma futura comparação, também interessa saber qual versão estava disponível antes da coleta e como as hospedagens foram configuradas.

Para cada episódio entre planos reais, identifique a versão pública do medidor e o commit antes da primeira rodada. Vincule à mesma publicação o SHA-256 do pacote WordPress importado, as versões e as configurações de cache de cada plano, a cidade e a conexão da sonda, o critério de escolha da tomada e o período. Disponibilize as tentativas previstas, inclusive as que falharam, com o registro bruto e os comprovantes de preço usados. Essas informações permitem que outras pessoas examinem a comparação e refaçam o teste nas condições que conseguirem reproduzir.

O exemplo local é anterior a esta distribuição. As visitas arquivadas identificam a versão do Chromium. O plano não guardou o commit da execução e o campo de hash do pacote WordPress está vazio. O [manifesto de fontes](FONTES.json) identifica a revisão usada para preparar a edição pública e descreve as adaptações. Os dados demonstram o funcionamento do medidor. Uma afirmação sobre hospedagens precisa de medições nesses planos.

## Licença

A UQBITZ disponibiliza o código deste medidor sob a [licença MIT](LICENSE). Playwright e Chromium seguem suas respectivas licenças. O nome UQBITZ identifica quem realizou o trabalho. [Documentação dos contextos de navegador do Playwright](https://playwright.dev/docs/browser-contexts)
