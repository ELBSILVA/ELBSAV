# ELBS — leitor de cartões-resposta

App Android da **Central de Avaliações** (IEMA Pleno de Coroatá). Lê pela câmera os cartões-resposta
gerados pelo sistema, confere com o gabarito e envia as notas para o computador pela rede Wi-Fi.

## Baixar o APK
Na aba **Releases** deste repositório, abra a versão mais recente e baixe **ELBS.apk**.
No celular, permita "instalar apps desconhecidos" para o navegador/arquivos e instale.

## Como funciona
- **Câmera ao vivo**: aponte para o cartão; quando os 4 quadrados pretos aparecem, o app lê sozinho.
- **Ler fotos**: escolha fotos da galeria ou tire uma foto na hora.
- **Revisão**: dupla marcação, marcação fraca ou rasura ficam em amarelo e precisam ser confirmadas antes de salvar.
- **Sem internet**: em *Conexão com o computador*, toque em *Baixar provas para usar sem rede*. As notas lidas
  ficam guardadas e são enviadas depois em *Leituras → Enviar pendentes*.
- **Planilha**: *Leituras → Planilha (CSV)* salva em `Downloads/ELBS`.

## Conectar ao computador
1. No computador, abra a Central de Avaliações e vá em **Correção → Leitor de cartões**.
2. Anote o endereço (ex.: `192.168.0.10:5000`) e o **PIN** que aparecem na tela.
3. No app, em **Conexão com o computador**, digite os dois e toque em **Conectar**.

Pela rede, o computador só libera o leitor de cartões, e só com o PIN. O resto do sistema continua acessível apenas no próprio computador.

## Formato do cartão
Formato próprio, sem dados pessoais no código de leitura: 4 marcadores nos cantos, faixa de código com
o número do cartão (20 bits + verificação) e bolhas em posições fixas. As mesmas coordenadas são usadas para
imprimir e para ler. Aceita A–E, A–D, A–C (TEA), Verdadeiro/Falso e Sim/Não, e o Nº do aluno por bolhas nas provas sem nome.

## Para desenvolvedores
- A tela do app é a mesma do leitor web: `app/src/main/assets/leitor/leitor.html` e `omr.js`
  (cópias de `GERAR PROVAS/leitor/`). Ao mudar o leitor na Central, copie os dois arquivos para cá.
- Cada `push` na branch `main` compila o APK pelo GitHub Actions e publica uma Release.


## Versão 1.1.0 — app completo (funciona sem o computador)

- Turmas e alunos: cadastrar, colar lista, retirar/reativar.
- Provas: montar por partes (A–E, V/F, Sim/Não, discursivas), gabarito, cartões com nome e cartão em branco, imprimir/PDF (1, 2 ou 4 por folha).
- Correção: câmera, fotos da galeria ou à mão (discursivas ✓/✗); resultados, acertos por questão e planilha CSV.
- Sincronizar com a Central de Avaliações (mesmo Wi-Fi, PIN): envia turmas, alunos, provas e notas; recebe tudo do computador.
- Backup/restauração em arquivo (Downloads/ELBS).
