export type LangCode = "en" | "ta" | "hi" | "de" | "ja";

export function getStoredLang(): LangCode {
  if (typeof window === "undefined") return "en";
  const v = window.localStorage.getItem("harmonix_lang");
  if (v === "en" || v === "ta" || v === "hi" || v === "de" || v === "ja") return v;
  return "en";
}

export interface StepCopy {
  title: string;
  tip: string;
  hint: string;
  voice: string;
}

interface UiCopy {
  guidePromptTitle: string;
  guidePromptDesc: string;
  guideYes: string;
  guideNo: string;
  guideContinue: string;
  guideReplay: string;
  common: {
    continueBtn: string;
    startScan: string;
    lock: string;
    unlock: string;
    sampleNotice: string;
    phases: { capture: string; analyze: string; finish: string };
    cards: {
      stiffness: string;
      weight: string;
      thickness: string;
      basePitch: string;
      supportType: string;
      addedWeight: string;
      naturalFreq: string;
      stability: string;
      strength: string;
      overallResult: string;
      pass: string;
      needsCheck: string;
      stiffeningBoost: string;
      shakingStrength: string;
      fatigueLife: string;
      peakLoad: string;
      safeLimit: string;
      safetyFactor: string;
      reportTitle: string;
      safetyScore: string;
      bare: string;
      lightSmd: string;
      arduinoMcu: string;
      heavy: string;
      previewTone: string;
      stopTone: string;
      compCrystal: string;
      compCpu: string;
      compCap: string;
    };
  };
  steps: Record<string, StepCopy>;
}

const I18N: Record<LangCode, UiCopy> = {
  en: {
    guidePromptTitle: "Need 3D Placement Guide?",
    guidePromptDesc: "Show realistic 3D device placement & voice instructions before each step?",
    guideYes: "Yes, Show Guide",
    guideNo: "No, Skip",
    guideContinue: "Start Step",
    guideReplay: "Replay",
    common: {
      continueBtn: "Continue",
      startScan: "Start Board Scan",
      lock: "Lock",
      unlock: "Unlock",
      sampleNotice: "Sample preview — run Board Scan to inspect your own item.",
      phases: { capture: "1. Capture", analyze: "2. Analyze", finish: "3. Report" },
      cards: {
        stiffness: "Stiffness",
        weight: "Weight",
        thickness: "THICKNESS",
        basePitch: "Base Pitch",
        supportType: "Support Type",
        addedWeight: "Added Part Weight",
        naturalFreq: "Natural Frequency",
        stability: "Stability",
        strength: "Strength",
        overallResult: "OVERALL RESULT:",
        pass: "PASS",
        needsCheck: "NEEDS CHECK",
        stiffeningBoost: "Screws made board stiffer by:",
        shakingStrength: "Shaking strength:",
        fatigueLife: "Life before cracking:",
        peakLoad: "PEAK LOAD",
        safeLimit: "SAFE LIMIT",
        safetyFactor: "SAFETY FACTOR",
        reportTitle: "INSPECTION REPORT",
        safetyScore: "Safety Score",
        bare: "Bare",
        lightSmd: "Light SMD",
        arduinoMcu: "Arduino/MCU",
        heavy: "Heavy",
        previewTone: "Preview harmonic tone",
        stopTone: "Stop harmonic preview",
        compCrystal: "Timing Crystal (Fragile)",
        compCpu: "Main Processor Chip",
        compCap: "Ceramic Cap (Cracks easily)",
      },
    },
    steps: {
      "/setup": {
        title: "Sensor Ready",
        tip: "Camera & AI check",
        hint: "Hold phone upright · Allow camera access",
        voice: "Hold your phone upright and allow camera access to check your camera.",
      },
      "/scan": {
        title: "Board Scan",
        tip: "Auto-lock edges",
        hint: "Place flat on plain desk · Hold 30 cm above",
        voice: "Place the item flat on a plain desk and hold your phone 30 centimeters directly above.",
      },
      "/material": {
        title: "Surface Profile",
        tip: "AI surface & finish match",
        hint: "Keep even lighting · Avoid glare",
        voice: "Keep even lighting on the surface so AI can match the surface profile.",
      },
      "/viewport": {
        title: "3D AR Chladni Grains",
        tip: "Live sand grains & 3D mesh",
        hint: "Hold 30 cm steady · Switch AR / 3D / 2D",
        voice: "Hold your phone steady above the item while Chladni sand grains lock.",
      },
      "/measure": {
        title: "Dimensional Metrology",
        tip: "Scale, angles & squareness",
        hint: "Select reference object or enter known mm",
        voice: "Select a reference scale or inspect pixel ratios and corner squareness.",
      },
      "/inspect": {
        title: "Defect Inspection",
        tip: "OpenCV CIE-LAB & morphology scan",
        hint: "Inspecting scratches, cracks, pits, stains & glare",
        voice: "Inspecting surface uniformity and optical defects with OpenCV.",
      },
      "/tuner": {
        title: "Vibration Check",
        tip: "Support & load",
        hint: "Pick how the item is resting",
        voice: "Select how your item is supported on the table.",
      },
      "/modes": {
        title: "Chladni Modes",
        tip: "Wave shapes",
        hint: "Review vibration pattern",
        voice: "Review the active Chladni vibration pattern for your setup.",
      },
      "/safety": {
        title: "Part Safety",
        tip: "Safe placement",
        hint: "Place supports at green safe spots",
        voice: "Place supports at the green safe spots to protect delicate parts.",
      },
      "/stress": {
        title: "Stress Map",
        tip: "Peak load",
        hint: "Keep delicate parts out of red zones",
        voice: "Keep delicate parts away from the red high-load zones.",
      },
      "/defects": {
        title: "Health Check",
        tip: "NDT damage scan",
        hint: "Keep steady · Checking condition",
        voice: "Keep the item steady while AI checks for structural damage.",
      },
      "/export": {
        title: "Final Report",
        tip: "Save & share",
        hint: "Check complete · Download CSV, DXF, JSON or PDF",
        voice: "Inspection complete. You can now export your quality report.",
      },
    },
  },
  ta: {
    guidePromptTitle: "3D வழிகாட்டி தேவையா?",
    guidePromptDesc: "ஒவ்வொரு படிக்கும் முன் சாதனத்தை வைக்கும் 3D அனிமேஷன் மற்றும் குரல் வழிகாட்டியைக் காட்டவா?",
    guideYes: "ஆம், காட்டு",
    guideNo: "வேண்டாம், தவிர்",
    guideContinue: "தொடங்கு",
    guideReplay: "மீண்டும்",
    common: {
      continueBtn: "தொடர்க",
      startScan: "ஸ்கேன் தொடங்கு",
      lock: "பூட்டு",
      unlock: "திற",
      sampleNotice: "மாதிரி தரவு — உங்கள் பொருளைச் சோதிக்க ஸ்கேன் செய்யவும்.",
      phases: { capture: "1. பதிவு", analyze: "2. ஆய்வு", finish: "3. அறிக்கை" },
      cards: {
        stiffness: "விறைப்பு",
        weight: "எடை",
        thickness: "தடிமன்",
        basePitch: "அடிப்படை சுருதி",
        supportType: "தாங்கும் வகை",
        addedWeight: "கூடுதல் எடை",
        naturalFreq: "இயல்பு அதிர்வெண்",
        stability: "நிலைத்தன்மை",
        strength: "வலிமை",
        overallResult: "முடிவு:",
        pass: "தேர்ச்சி",
        needsCheck: "சோதனை தேவை",
        stiffeningBoost: "திருகுகளால் கூடிய விறைப்பு:",
        shakingStrength: "அதிர்வு வலிமை:",
        fatigueLife: "விரிசல் இல்லா ஆயுள்:",
        peakLoad: "உச்ச அழுத்தம்",
        safeLimit: "பாதுகாப்பு வரம்பு",
        safetyFactor: "பாதுகாப்பு காரணி",
        reportTitle: "ஆய்வு அறிக்கை",
        safetyScore: "பாதுகாப்பு மதிப்பெண்",
        bare: "வெற்று",
        lightSmd: "சிறு பாகம்",
        arduinoMcu: "கட்டுப்பாட்டு சிப்",
        heavy: "கனமானது",
        previewTone: "ஒலி முன்னோட்டம்",
        stopTone: "ஒலி நிறுத்து",
        compCrystal: "நேர படிகம் (மென்மையானது)",
        compCpu: "முதன்மை செயலாளர்",
        compCap: "மின்தேக்கி (உடையக்கூடியது)",
      },
    },
    steps: {
      "/setup": {
        title: "சென்சார் தயார்",
        tip: "கேமரா & AI சோதனை",
        hint: "தொலைபேசியை நேராகப் பிடித்து கேமரா அனுமதி அளிக்கவும்",
        voice: "தொலைபேசியை நேராகப் பிடித்து கேமரா அனுமதியை வழங்கவும்.",
      },
      "/scan": {
        title: "பலகை ஸ்கேன்",
        tip: "தானியங்கி P1–P4",
        hint: "மேசையில் சமமாக வைத்து 30 செ.மீ மேலே நேராகப் பிடிக்கவும்",
        voice: "பொருளை மேசையில் சமமாக வைத்து, தொலைபேசியை 30 சென்டிமீட்டர் மேலே நேராகப் பிடிக்கவும்.",
      },
      "/material": {
        title: "பொருள் அடையாளம்",
        tip: "AI பொருள் தேர்வு",
        hint: "சீரான வெளிச்சத்தில் பலகையைக் காட்டவும்",
        voice: "மேற்பரப்பு சரியாகத் தெரிய சீரான வெளிச்சத்தை வைத்திருக்கவும்.",
      },
      "/viewport": {
        title: "நேரடி AR காட்சி",
        tip: "AR அலைவரிசை",
        hint: "30 செ.மீ உயரத்தில் அசையாமல் பிடிக்கவும்",
        voice: "பொருளின் மேல் 30 சென்டிமீட்டர் உயரத்தில் தொலைபேசியை அசையாமல் பிடிக்கவும்.",
      },
      "/tuner": {
        title: "கட்டமைப்பு இரட்டை",
        tip: "FEM தீர்வு",
        hint: "பொருளின் தாங்கும் நிலையைத் தேர்ந்தெடுக்கவும்",
        voice: "பொருள் மேசையில் இருக்கும் விதத்திற்கு ஏற்ப தாங்கும் நிலையைத் தேர்ந்தெடுக்கவும்.",
      },
      "/modes": {
        title: "அதிர்வு வடிவங்கள்",
        tip: "தானியங்கி தேர்வு",
        hint: "அமைதியான கோடுகளைச் சரிபார்க்கவும்",
        voice: "உங்கள் அமைப்பிற்கு ஏற்ற அதிர்வு வடிவத்தைச் சரிபார்க்கவும்.",
      },
      "/safety": {
        title: "பாகம் பாதுகாப்பு",
        tip: "தாங்கி பாதுகாப்பு",
        hint: "பச்சை புள்ளிகளில் தாங்கிகளை வைக்கவும்",
        voice: "பாகங்களைப் பாதுகாக்க பச்சை நிற அமைதிப் புள்ளிகளில் தாங்கிகளை வைக்கவும்.",
      },
      "/stress": {
        title: "அழுத்த வரைபடம்",
        tip: "அதிகபட்ச அழுத்தம்",
        hint: "சிவப்பு பகுதிகளில் இருந்து பாகங்களைத் தள்ளி வைக்கவும்",
        voice: "சிவப்பு நிற அதிக அழுத்தப் பகுதிகளிலிருந்து முக்கிய பாகங்களைத் தள்ளி வைக்கவும்.",
      },
      "/defects": {
        title: "கடின NDT சோதனை",
        tip: "AI குறைபாடு ஆய்வு",
        hint: "நிலையான வெப்பநிலையில் ஆய்வை உறுதிப்படுத்தவும்",
        voice: "நுண்ணிய விரிசல்கள் உள்ளதா என AI பரிசோதிக்கிறது.",
      },
      "/export": {
        title: "ஆய்வு அறிக்கை",
        tip: "DXF · JSON · PDF",
        hint: "ஆய்வு முடிந்தது · அறிக்கையைப் பதிவிறக்கவும்",
        voice: "ஆய்வு முடிந்தது. உங்கள் அறிக்கையைப் பதிவிறக்கம் செய்யலாம்.",
      },
    },
  },
  hi: {
    guidePromptTitle: "क्या 3D गाइड चाहिए?",
    guidePromptDesc: "हर चरण से पहले डिवाइस रखने का 3D एनीमेशन और वॉयस गाइड दिखाएं?",
    guideYes: "हाँ, गाइड दिखाएं",
    guideNo: "नहीं, छोड़ें",
    guideContinue: "शुरू करें",
    guideReplay: "दोहराएं",
    common: {
      continueBtn: "आगे बढ़ें",
      startScan: "स्कैन शुरू करें",
      lock: "लॉक",
      unlock: "अनलॉक",
      sampleNotice: "नमूना डेटा — अपने आइटम की जांच के लिए बोर्ड स्कैन चलाएं।",
      phases: { capture: "1. कैप्चर", analyze: "2. विश्लेषण", finish: "3. रिपोर्ट" },
      cards: {
        stiffness: "कठोरता",
        weight: "वज़न",
        thickness: "मोटाई",
        basePitch: "मूल आवृत्ति",
        supportType: "सपोर्ट प्रकार",
        addedWeight: "अतिरिक्त वज़न",
        naturalFreq: "प्राकृतिक आवृत्ति",
        stability: "स्थिरता",
        strength: "मज़बूती",
        overallResult: "परिणाम:",
        pass: "पास",
        needsCheck: "जांच आवश्यक",
        stiffeningBoost: "स्क्रू से बढ़ी कठोरता:",
        shakingStrength: "कंपन शक्ति:",
        fatigueLife: "दरार से पहले जीवन:",
        peakLoad: "अधिकतम दबाव",
        safeLimit: "सुरक्षित सीमा",
        safetyFactor: "सुरक्षा गुणांक",
        reportTitle: "निरीक्षण रिपोर्ट",
        safetyScore: "सुरक्षा स्कोर",
        bare: "खाली",
        lightSmd: "हल्का SMD",
        arduinoMcu: "माइक्रोकंट्रोलर",
        heavy: "भारी",
        previewTone: "ध्वनि सुनें",
        stopTone: "ध्वनि रोकें",
        compCrystal: "टाइमिंग क्रिस्टल (नाज़ुक)",
        compCpu: "मुख्य प्रोसेसर चिप",
        compCap: "सिरेमिक कैप (जल्दी टूटता है)",
      },
    },
    steps: {
      "/setup": {
        title: "सेंसर तैयार",
        tip: "कैमरा और AI जांच",
        hint: "फ़ोन सीधा रखें और कैमरा अनुमति दें",
        voice: "अपना फ़ोन सीधा रखें और कैमरा अनुमति दें।",
      },
      "/scan": {
        title: "बोर्ड स्कैन",
        tip: "ऑटो-लॉक P1–P4",
        hint: "समतल मेज़ पर रखें · 30 सेमी ऊपर सीधा पकड़ें",
        voice: "वर्कपीस को समतल मेज़ पर रखें और फ़ोन को 30 सेंटीमीटर ऊपर समानांतर पकड़ें।",
      },
      "/material": {
        title: "सामग्री पहचान",
        tip: "AI सतह मिलान",
        hint: "बराबर रोशनी रखें · तेज़ चमक से बचें",
        voice: "सही सतह पहचान के लिए बराबर रोशनी बनाए रखें।",
      },
      "/viewport": {
        title: "लाइव AR व्यू",
        tip: "नोडल ओवरले",
        hint: "30 सेमी ऊपर स्थिर पकड़ें",
        voice: "AR ओवरले लॉक होने तक फ़ोन को 30 सेंटीमीटर ऊपर स्थिर रखें।",
      },
      "/tuner": {
        title: "स्ट्रक्चरल ट्विन",
        tip: "ऑप्टिकल + FEM",
        hint: "सपोर्ट स्थिति चुनें (फ़ोम या स्टैंडऑफ़)",
        voice: "वर्कपीस के सपोर्ट के अनुसार सही सीमा स्थिति चुनें।",
      },
      "/modes": {
        title: "कंपन आकार",
        tip: "ऑटो-चयनित",
        hint: "माउंट के अनुसार नोडल रेखाएं जांचें",
        voice: "अपनी माउंटिंग के अनुसार सक्रिय कंपन आकार की जांच करें।",
      },
      "/safety": {
        title: "पार्ट सुरक्षा",
        tip: "स्टैंडऑफ़ शील्ड",
        hint: "हरे शांत बिंदुओं पर स्टैंडऑफ़ लगाएं",
        voice: "नाज़ुक पुर्जों की सुरक्षा के लिए हरे शांत बिंदुओं पर स्टैंडऑफ़ लगाएं।",
      },
      "/stress": {
        title: "तनाव मानचित्र",
        tip: "अधिकतम तनाव",
        hint: "पुर्जों को लाल क्षेत्रों से दूर रखें",
        voice: "संवेदनशील पुर्जों को लाल उच्च तनाव क्षेत्र से दूर रखें।",
      },
      "/defects": {
        title: "हार्श NDT",
        tip: "मल्टीमोडल AI",
        hint: "स्थिर तापमान पर स्वास्थ्य जांचें",
        voice: "मल्टीमोडल AI सूक्ष्म दरारों और खराबी की जांच कर रहा है।",
      },
      "/export": {
        title: "ऑडिट रिपोर्ट",
        tip: "DXF · JSON · PDF",
        hint: "जांच पूर्ण · रिपोर्ट डाउनलोड करें",
        voice: "निरीक्षण पूरा हुआ। अब आप अपनी रिपोर्ट डाउनलोड कर सकते हैं।",
      },
    },
  },
  de: {
    guidePromptTitle: "3D-Anleitung anzeigen?",
    guidePromptDesc: "Vor jedem Schritt eine realistische 3D-Platzierungsanimation mit Sprachführung starten?",
    guideYes: "Ja, zeigen",
    guideNo: "Nein, überspringen",
    guideContinue: "Schritt starten",
    guideReplay: "Wiederholen",
    common: {
      continueBtn: "Weiter",
      startScan: "Scan starten",
      lock: "Sperren",
      unlock: "Entsperren",
      sampleNotice: "Beispieldaten — starten Sie einen Scan für Ihr eigenes Bauteil.",
      phases: { capture: "1. Erfassen", analyze: "2. Analyse", finish: "3. Bericht" },
      cards: {
        stiffness: "Steifigkeit",
        weight: "Gewicht",
        thickness: "DICKE",
        basePitch: "Grundfrequenz",
        supportType: "Lagerung",
        addedWeight: "Zusatzlast",
        naturalFreq: "Eigenfrequenz",
        stability: "Stabilität",
        strength: "Festigkeit",
        overallResult: "ERGEBNIS:",
        pass: "BESTANDEN",
        needsCheck: "PRÜFUNG NÖTIG",
        stiffeningBoost: "Steifigkeitsgewinn:",
        shakingStrength: "Schwingungsstärke:",
        fatigueLife: "Lebensdauer:",
        peakLoad: "SPITZENLAST",
        safeLimit: "GRENZWERT",
        safetyFactor: "SICHERHEITSFAKTOR",
        reportTitle: "PRÜFBERICHT",
        safetyScore: "Sicherheitswert",
        bare: "Leer",
        lightSmd: "Leicht SMD",
        arduinoMcu: "Arduino/MCU",
        heavy: "Schwer",
        previewTone: "Ton anhören",
        stopTone: "Ton stoppen",
        compCrystal: "Taktquarz (Empfindlich)",
        compCpu: "Hauptprozessor-Chip",
        compCap: "Keramikkondensator (Bruchanfällig)",
      },
    },
    steps: {
      "/setup": {
        title: "Sensorbereit",
        tip: "Kamera & KI-Check",
        hint: "Telefon aufrecht halten · Kamerazugriff erlauben",
        voice: "Halten Sie das Telefon aufrecht und erlauben Sie den Kamerazugriff.",
      },
      "/scan": {
        title: "Board-Scan",
        tip: "Auto-Lock P1–P4",
        hint: "Flach auf Tisch legen · 30 cm parallel halten",
        voice: "Legen Sie das Bauteil flach auf einen ruhigen Tisch und halten Sie das Telefon 30 Zentimeter parallel darüber.",
      },
      "/material": {
        title: "Material-ID",
        tip: "KI-Substratabgleich",
        hint: "Gleichmäßiges Licht · Blendung vermeiden",
        voice: "Sorgen Sie für gleichmäßiges Licht für die Materialerkennung.",
      },
      "/viewport": {
        title: "Live-AR-Twin",
        tip: "Knotenlinien-AR",
        hint: "30 cm ruhig halten · Langsam bewegen",
        voice: "Halten Sie das Telefon ruhig 30 Zentimeter über dem Bauteil.",
      },
      "/tuner": {
        title: "Struktur-Twin",
        tip: "Optik + FEM-Löser",
        hint: "Lagerung wählen (Schaum vs. Abstandshalter)",
        voice: "Wählen Sie die passende Lagerungsbedingung für Ihr Bauteil.",
      },
      "/modes": {
        title: "Schwingungsform",
        tip: "Automatisch gewählt",
        hint: "Knotenlinien passend zur Halterung prüfen",
        voice: "Prüfen Sie die aktive Schwingungsform für Ihre Halterung.",
      },
      "/safety": {
        title: "Bauteilschutz",
        tip: "Abstandshalter",
        hint: "Stützen an grünen Knotenpunkten setzen",
        voice: "Platzieren Sie Abstandshalter an den grünen ruhigen Knotenpunkten.",
      },
      "/stress": {
        title: "Spannungskarte",
        tip: "Von-Mises-Spitze",
        hint: "Bauteile aus roten Zonen fernhalten",
        voice: "Halten Sie empfindliche Bauteile von den roten Spannungszonen fern.",
      },
      "/defects": {
        title: "Harsh NDT",
        tip: "Multimodale KI",
        hint: "Konstante Umgebung · Struktur prüfen",
        voice: "Die multimodale KI prüft jetzt auf Mikrorisse und Delamination.",
      },
      "/export": {
        title: "Prüfbericht",
        tip: "DXF · JSON · PDF",
        hint: "Prüfung fertig · Bericht herunterladen",
        voice: "Prüfung abgeschlossen. Sie können den Bericht jetzt herunterladen.",
      },
    },
  },
  ja: {
    guidePromptTitle: "3D配置ガイドを表示しますか？",
    guidePromptDesc: "各ステップの前に3Dデバイス配置アニメーションと音声ガイダンスを表示しますか？",
    guideYes: "はい、表示する",
    guideNo: "スキップ",
    guideContinue: "開始",
    guideReplay: "再生",
    common: {
      continueBtn: "次へ",
      startScan: "スキャン開始",
      lock: "固定",
      unlock: "解除",
      sampleNotice: "サンプル表示 — ご自身の対象物を検査するにはスキャンを実行してください。",
      phases: { capture: "1. 撮影", analyze: "2. 解析", finish: "3. レポート" },
      cards: {
        stiffness: "剛性",
        weight: "重量",
        thickness: "厚さ",
        basePitch: "基本周波数",
        supportType: "支持方法",
        addedWeight: "付加重量",
        naturalFreq: "固有振動数",
        stability: "安定性",
        strength: "強度",
        overallResult: "総合結果:",
        pass: "合格",
        needsCheck: "要確認",
        stiffeningBoost: "固定による剛性向上:",
        shakingStrength: "振動強度:",
        fatigueLife: "耐久寿命:",
        peakLoad: "最大負荷",
        safeLimit: "許容限界",
        safetyFactor: "安全率",
        reportTitle: "検査レポート",
        safetyScore: "安全スコア",
        bare: "素板",
        lightSmd: "軽量SMD",
        arduinoMcu: "マイコン搭載",
        heavy: "重量部品",
        previewTone: "共振音を試聴",
        stopTone: "試聴を停止",
        compCrystal: "水晶振動子（繊細）",
        compCpu: "メインCPUチップ",
        compCap: "セラミックコンデンサ（割れ注意）",
      },
    },
    steps: {
      "/setup": {
        title: "センサー準備",
        tip: "カメラ・AI確認",
        hint: "端末を垂直に持ちカメラを許可",
        voice: "端末をまっすぐ持ち、カメラの使用を許可してください。",
      },
      "/scan": {
        title: "ボードスキャン",
        tip: "自動ロック P1–P4",
        hint: "机に平らに置き、30cm真上に水平保持",
        voice: "対象物を平らな机に置き、スマートフォンを30センチ真上に水平に構えてください。",
      },
      "/material": {
        title: "材質判定",
        tip: "AI表面解析",
        hint: "均一な照明を保つ・反射を避ける",
        voice: "正確な表面解析のため、均一な照明を保ってください。",
      },
      "/viewport": {
        title: "ライブAR",
        tip: "節線オーバーレイ",
        hint: "30cm上で静止・ゆっくり移動",
        voice: "ARオーバーレイが固定されるまで、30センチ上で端末を安定させてください。",
      },
      "/tuner": {
        title: "構造ツイン",
        tip: "光学+FEM解析",
        hint: "支持条件を選択（フォーム/スタンドオフ）",
        voice: "対象物の支持条件に合わせて境界条件を選択してください。",
      },
      "/modes": {
        title: "振動モード",
        tip: "自動選択済み",
        hint: "固定位置に合う節線を確認",
        voice: "現在の固定方法に一致する振動モードを確認してください。",
      },
      "/safety": {
        title: "部品保護",
        tip: "安全ノード配置",
        hint: "緑の静止ノードにスペーサーを配置",
        voice: "部品保護のため、緑色の静止ノードにスペーサーを配置してください。",
      },
      "/stress": {
        title: "応力マップ",
        tip: "最大応力解析",
        hint: "赤い高応力領域から部品を離す",
        voice: "壊れやすい部品を赤い高応力領域から離してください。",
      },
      "/defects": {
        title: "過酷環境NDT",
        tip: "マルチモーダルAI",
        hint: "安定した環境で欠陥を診断",
        voice: "マルチモーダルAIが微細亀裂や剥離を診断しています。",
      },
      "/export": {
        title: "検査レポート",
        tip: "DXF · JSON · PDF",
        hint: "検査完了・レポートをダウンロード",
        voice: "検査が完了しました。レポートをダウンロードできます。",
      },
    },
  },
};

export function getUiCopy(lang?: LangCode): UiCopy {
  const code = lang ?? getStoredLang();
  return I18N[code] ?? I18N.en;
}
