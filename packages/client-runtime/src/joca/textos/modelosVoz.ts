import type { JocaTexts } from "./tipos.ts";

/** What each voice model is good for, one sentence per entry. */
export const texts: JocaTexts = {
  exatas: {
    "Tiny, fast, and runs well on any hardware":
      "Muito pequeno, rápido e bom em qualquer computador",
    "Most accurate multilingual model in 14 languages.":
      "O modelo mais certeiro para várias línguas, com 14.",
    "Fast, accurate dictation in 14 languages on any hardware":
      "Ditado rápido e certeiro em 14 línguas, em qualquer computador",
    "Best all-around choice for English dictation": "A melhor escolha para ditar em inglês",
    "Fast and accurate transcription in many European languages":
      "Transcrição rápida e certeira em muitas línguas europeias",
    "Consistently strong in many languages, best for Greek and Polish":
      "Bom em muitas línguas, melhor em grego e polaco",
    "Broadest language support, but may run a bit slow":
      "O que percebe mais línguas, mas pode ser um pouco lento",
    "Multilingual, very accurate in Italian and Spanish.":
      "Várias línguas, muito certeiro em italiano e espanhol.",
    "Best on Apple Silicon or discrete GPUs":
      "Melhor em Macs com Apple Silicon ou com placa gráfica dedicada",
    "Best accuracy across 25 European languages": "O mais certeiro em 25 línguas europeias",
    "Fast and accurate, great overall multilingual pick":
      "Rápido e certeiro, uma ótima escolha para várias línguas",
    "Excellent English only model, runs on any hardware":
      "Excelente, só para inglês, em qualquer computador",
    "Most accurate small model for European languages":
      "O modelo pequeno mais certeiro para línguas europeias",
    "Very accurate English.": "Muito certeiro em inglês.",
    "Slow without a GPU.": "Lento sem placa gráfica.",
    "Slow without a GPU": "Lento sem placa gráfica",
    "Best for Arabic and Arabic/English speakers": "O melhor para árabe, ou árabe com inglês",
    "Best for Chinese, Cantonese, and Asian languages with English":
      "O melhor para chinês, cantonês e línguas asiáticas com inglês",
    "Best for Japanese, good at Thai, Indonesian, Malay":
      "O melhor para japonês, bom em tailandês, indonésio e malaio",
    "Good for Mandarin, English, Japanese": "Bom para mandarim, inglês e japonês",
    "Russian only.": "Só russo.",
    "Best for Russian dictation.": "O melhor para ditar em russo.",
    "English may be unreliable.": "O inglês pode falhar.",
    "Extremely fast English transcription, best on GPU":
      "Transcrição em inglês muito rápida, melhor com placa gráfica",
    "Accurate with translation support.": "Certeiro, e também traduz.",
    "Best with GPU": "Melhor com placa gráfica",
    "Best with a GPU": "Melhor com placa gráfica",
    "For clinicians dictating notes.": "Para profissionais de saúde que ditam notas.",
    "Poor on general speech": "Fraco na fala do dia a dia",
    "Tiny English model, virtually instant even on CPU":
      "Muito pequeno, só inglês, quase imediato em qualquer computador",
    "For overlapping speakers in meetings, not for solo dictation":
      "Para reuniões com várias pessoas a falar ao mesmo tempo, não para ditar sozinho",
    "Top accuracy across languages.": "Dos mais certeiros em várias línguas.",
    "Best on Apple Silicon or a GPU": "Melhor em Macs com Apple Silicon ou com placa gráfica",
    "Best on Apple Silicon or a GPU.": "Melhor em Macs com Apple Silicon ou com placa gráfica.",
    "Instant Mandarin, Japanese, Korean on any machine.":
      "Mandarim, japonês e coreano na hora, em qualquer computador.",
    "Weak Cantonese": "Fraco em cantonês",
    "Most languages at usable accuracy.": "O maior número de línguas com acerto razoável.",
    "Wide language support in a relatively small model.":
      "Muitas línguas num modelo relativamente pequeno.",
    "Accurate in many languages.": "Certeiro em muitas línguas.",
    "Taiwan Mandarin with English mixed in.": "Mandarim de Taiwan misturado com inglês.",
    "Traditional script, no punctuation": "Escrita tradicional, sem pontuação",
    "Natural voices, most of them English.": "Vozes naturais, a maioria inglesas.",
    "Fastest with a GPU.": "Mais rápido com placa gráfica.",
    "One voice, made for Chinese.": "Uma voz, feita para chinês.",
    "One voice, made for French.": "Uma voz, feita para francês.",
    "Smaller than Qwen3-TTS.": "Mais pequeno do que o Qwen3-TTS.",
    "Natural recorded voices, smaller and faster than Qwen3-TTS 1.7B.":
      "Vozes gravadas naturais, mais pequeno e rápido do que o Qwen3-TTS 1.7B.",
    "The most natural voices, and the most accurate.": "As vozes mais naturais e mais certeiras.",
    "Needs a GPU and about 7 GB of memory.":
      "Precisa de placa gráfica e de cerca de 7 GB de memória.",
    "Tiny, and fast on any computer.": "Muito pequeno e rápido em qualquer computador.",
    "Small, and fast on any computer.": "Pequeno e rápido em qualquer computador.",
    "Small, and fast without a GPU.": "Pequeno e rápido sem placa gráfica.",
    "The smallest model, and fast on any computer.":
      "O modelo mais pequeno, rápido em qualquer computador.",
    "Eight English voices.": "Oito vozes inglesas.",
    "Ten English voices.": "Dez vozes inglesas.",
    "Needs a GPU.": "Precisa de placa gráfica.",
    "Nine English voices.": "Nove vozes inglesas.",
    "One English voice.": "Uma voz inglesa.",
    "Five Danish voices.": "Cinco vozes dinamarquesas.",
    "Ten English voices in 39 MB.": "Dez vozes inglesas em 39 MB.",
    "Fast on any computer.": "Rápido em qualquer computador.",
    "Tiny and fast.": "Muito pequeno e rápido.",
    "Small and fast.": "Pequeno e rápido.",
    "For non-commercial use only.": "Só para uso não comercial.",
    "For non-commercial research only.": "Só para investigação não comercial.",
    "Over 100 voices in 16 languages; each voice speaks its own.":
      "Mais de 100 vozes em 16 línguas; cada voz fala a sua.",
    "20 voices in 9 languages.": "20 vozes em 9 línguas.",
    "Four voices in 23 languages.": "Quatro vozes em 23 línguas.",
    "Three voices in 11 languages.": "Três vozes em 11 línguas.",
    "One voice in 5 languages.": "Uma voz em 5 línguas.",
    "Slow; needs a fast GPU.": "Lento; precisa de uma placa gráfica rápida.",
    "Slow to start; needs a fast GPU.": "Demora a arrancar; precisa de uma placa gráfica rápida.",
    "Qwen3-TTS 1.7B, reading in recorded voices.": "Qwen3-TTS 1.7B, a ler com vozes gravadas.",
    "Recorded voices in 5 languages.": "Vozes gravadas em 5 línguas.",
    "Recorded voices in 9 languages.": "Vozes gravadas em 9 línguas.",
    "Recorded voices in 19 languages.": "Vozes gravadas em 19 línguas.",
    "Recorded voices in hundreds of languages.": "Vozes gravadas em centenas de línguas.",
    "Recorded voices, for Chinese and English.": "Vozes gravadas, para chinês e inglês.",
    "Recorded voices, for English and Chinese.": "Vozes gravadas, para inglês e chinês.",
    "Recorded voices, for Taiwanese Mandarin and English.":
      "Vozes gravadas, para mandarim de Taiwan e inglês.",
  },
  padroes: {
    "{0} speech-to-text.": "{0}, passa voz a texto.",
  },
};
