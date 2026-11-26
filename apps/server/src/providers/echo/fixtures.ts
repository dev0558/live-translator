/**
 * Parallel sentences for the echo provider, so the UI can be exercised with real scripts
 * (Arabic RTL, CJK without spaces, Devanagari) without calling a paid service.
 * Keys are the BCP-47 tags the echo provider reports as "detected". These are test strings
 * written for rendering checks, not reviewed translations.
 */
export const ECHO_SENTENCES: Record<string, readonly string[]> = {
  "en-US": [
    "Welcome everyone to this year's developer conference.",
    "Today we will talk about running language models on small devices.",
    "Please ask your questions at the end of the session.",
  ],
  "ar-AE": [
    "مرحبا بكم جميعا في مؤتمر المطورين لهذا العام.",
    "سنتحدث اليوم عن تشغيل النماذج اللغوية على الأجهزة الصغيرة.",
    "يرجى طرح أسئلتكم في نهاية الجلسة.",
  ],
  "zh-CN": ["欢迎大家来到今年的开发者大会。", "今天我们将讨论如何在小型设备上运行语言模型。", "请在会议结束时提出您的问题。"],
  "ja-JP": [
    "今年の開発者カンファレンスへようこそ。",
    "今日は小型デバイスで言語モデルを動かす方法についてお話しします。",
    "質問はセッションの最後にお願いします。",
  ],
  "hi-IN": [
    "इस वर्ष के डेवलपर सम्मेलन में आप सभी का स्वागत है।",
    "आज हम छोटे उपकरणों पर भाषा मॉडल चलाने के बारे में बात करेंगे।",
    "कृपया अपने प्रश्न सत्र के अंत में पूछें।",
  ],
  "es-ES": [
    "Bienvenidos todos a la conferencia de desarrolladores de este año.",
    "Hoy hablaremos de cómo ejecutar modelos de lenguaje en dispositivos pequeños.",
    "Por favor, hagan sus preguntas al final de la sesión.",
  ],
  "de-DE": [
    "Willkommen alle zur diesjährigen Entwicklerkonferenz.",
    "Heute sprechen wir darüber, wie man Sprachmodelle auf kleinen Geräten ausführt.",
    "Bitte stellen Sie Ihre Fragen am Ende der Sitzung.",
  ],
  "he-IL": [
    "ברוכים הבאים לכנס המפתחים של השנה.",
    "היום נדבר על הרצת מודלי שפה במכשירים קטנים.",
    "אנא שאלו את שאלותיכם בסוף המפגש.",
  ],
  "ur-PK": [
    "اس سال کی ڈویلپر کانفرنس میں آپ سب کو خوش آمدید۔",
    "آج ہم چھوٹے آلات پر زبان کے ماڈل چلانے کے بارے میں بات کریں گے۔",
    "براہ کرم اپنے سوالات سیشن کے آخر میں پوچھیں۔",
  ],
  "fa-IR": [
    "به کنفرانس توسعه\u200cدهندگان امسال خوش آمدید.",
    "امروز درباره اجرای مدل\u200cهای زبانی روی دستگاه\u200cهای کوچک صحبت می\u200cکنیم.",
    "لطفاً سؤالات خود را در پایان جلسه بپرسید.",
  ],
  "th-TH": [
    "ยินดีต้อนรับทุกคนสู่งานประชุมนักพัฒนาประจำปีนี้",
    "วันนี้เราจะพูดถึงการรันโมเดลภาษาบนอุปกรณ์ขนาดเล็ก",
    "กรุณาถามคำถามในช่วงท้ายของการบรรยาย",
  ],
  "bn-IN": [
    "এই বছরের ডেভেলপার সম্মেলনে সবাইকে স্বাগত।",
    "আজ আমরা ছোট ডিভাইসে ভাষা মডেল চালানো নিয়ে কথা বলব।",
    "অনুগ্রহ করে সেশনের শেষে আপনার প্রশ্ন করুন।",
  ],
  "as-IN": [
    "এই বছৰৰ ডেভেলপাৰ সন্মিলনলৈ সকলোকে স্বাগতম।",
    "আজি আমি সৰু ডিভাইচত ভাষা মডেল চলোৱাৰ বিষয়ে কথা পাতিম।",
    "অনুগ্ৰহ কৰি অধিবেশনৰ শেষত আপোনাৰ প্ৰশ্ন সোধক।",
  ],
  "ru-RU": [
    "Добро пожаловать всем на конференцию разработчиков этого года.",
    "Сегодня мы поговорим о запуске языковых моделей на небольших устройствах.",
    "Пожалуйста, задавайте вопросы в конце сессии.",
  ],
  "ko-KR": [
    "올해 개발자 컨퍼런스에 오신 것을 환영합니다.",
    "오늘은 작은 기기에서 언어 모델을 실행하는 방법에 대해 이야기하겠습니다.",
    "질문은 세션이 끝날 때 해 주세요.",
  ],
  "zh-TW": ["歡迎大家來到今年的開發者大會。", "今天我們將討論如何在小型裝置上執行語言模型。", "請在會議結束時提出您的問題。"],
  "pt-BR": [
    "Bem-vindos à conferência de desenvolvedores deste ano.",
    "Hoje vamos falar sobre como executar modelos de linguagem em dispositivos pequenos.",
    "Por favor, façam suas perguntas no final da sessão.",
  ],
};

export const ECHO_LANGUAGES = Object.keys(ECHO_SENTENCES);
