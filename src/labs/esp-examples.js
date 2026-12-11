// ==================== ESP32-LABOR: BEISPIELE ====================
//
// Kurze Programme für das Carrier-Board (Belegung aus esp32CarrierBoard.h) – zum Laden im Labor (📂 Beispiele).
// Nach den Sketchen aus dem Unterricht (Ordner ESP32_Programme), Pins auf die Platine angepasst.

export const ESP_EXAMPLES = [
  {
    id: 'blink', title: 'LED blinkt', board: { display: 'led' },
    code: `// Die unterste LED der Leiste (GPIO 9) blinkt.
// Die LEDs der Leiste sind nullaktiv: LOW = an, HIGH = aus.

const int LED = 9;

void setup()
{
  pinMode(LED, OUTPUT);
}

void loop()
{
  digitalWrite(LED, LOW);   // an
  delay(500);
  digitalWrite(LED, HIGH);  // aus
  delay(500);
}
`,
  },
  {
    id: 'knightrider', title: 'Lauflicht (Knight Rider)', board: { display: 'led' },
    code: `// Ein Licht läuft die LED-Leiste hinauf und wieder hinunter.

const int led[] = {9, 10, 14, 4, 33, 15, 13, 32};

void setup()
{
  for (int i = 0; i < 8; i++)
  {
    pinMode(led[i], OUTPUT);
    digitalWrite(led[i], HIGH);            // alle LEDs aus
  }
}

void loop()
{
  for (int c = 0; c < 8; c++)
  {
    digitalWrite(led[c], LOW);             // aktuelle LED an
    if (c > 0) digitalWrite(led[c - 1], HIGH);
    delay(150);
  }
  for (int c = 7; c >= 0; c--)
  {
    digitalWrite(led[c], LOW);
    if (c < 7) digitalWrite(led[c + 1], HIGH);
    delay(150);
  }
}
`,
  },
  {
    id: 'taster', title: 'Taster schaltet LEDs', board: { display: 'led' },
    code: `// Solange S1 … S4 gedrückt sind, leuchten LEDs der Leiste.
// Taster sind nullaktiv: gedrückt = LOW (deshalb INPUT_PULLUP).

const int taster[] = {5, 23, 19, 18};   // S1 S2 S3 S4
const int led[]    = {9, 10, 14, 4};

void setup()
{
  for (int i = 0; i < 4; i++)
  {
    pinMode(taster[i], INPUT_PULLUP);
    pinMode(led[i], OUTPUT);
  }
}

void loop()
{
  for (int i = 0; i < 4; i++)
  {
    digitalWrite(led[i], digitalRead(taster[i]));   // LOW (gedrückt) → LED an
  }
}
`,
  },
  {
    id: 'zaehler', title: 'Besucherzähler mit LCD', board: { display: 'led' },
    code: `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <esp32CarrierBoard.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);    // Adresse 0x27, 16 Spalten, 2 Zeilen

const int S4_CLEAR = 18;
const int S3_COUNT = 19;
const int S2_DOWN  = 23;
bool toggleStateS3;
bool toggleStateS2;
uint16_t count = 0;

void setup()
{
  Wire.begin(21, 22);                  // SDA = 21, SCL = 22
  lcd.init();
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Besucherz\\xe1hler");     // \\xe1 = ä im Display
  lcd.setCursor(0, 1);
  lcd.print("Anzahl:");

  pinMode(S2_DOWN, INPUT_PULLUP);
  pinMode(S3_COUNT, INPUT_PULLUP);
  pinMode(S4_CLEAR, INPUT_PULLUP);
}

void loop()
{
  char buf[6];
  sprintf(buf, "%5u", count);          // rechtsbündig
  lcd.setCursor(8, 1);
  lcd.print(buf);

  if (pinToggle(S3_COUNT, &toggleStateS3) == PRESS)
    count++;
  if (pinToggle(S2_DOWN, &toggleStateS2) == PRESS)
  {
    if (count != 0) count--;
  }
  if (digitalRead(S4_CLEAR) == PRESS)
    count = 0;
}
`,
  },
  {
    id: 'poti', title: 'Poti: Wert auf LCD und LED-Balken', board: { display: 'led', analog: 'poti' },
    code: `#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);
const int led[] = {9, 10, 14, 4, 33, 15, 13, 32};
const int POTI = 34;

void setup()
{
  lcd.init();
  for (int i = 0; i < 8; i++) pinMode(led[i], OUTPUT);
  lcd.print("Poti:");
}

void loop()
{
  int wert = analogRead(POTI);         // 0 … 4095
  float spannung = wert * 3.3 / 4095;
  int balken = map(wert, 0, 4095, 0, 8);

  lcd.setCursor(6, 0);
  lcd.print(wert);
  lcd.print("    ");
  lcd.setCursor(6, 1);
  lcd.print(spannung);
  lcd.print(" V  ");

  for (int i = 0; i < 8; i++)
    digitalWrite(led[i], i < balken ? LOW : HIGH);
  delay(100);
}
`,
  },
  {
    id: 'lm75', title: 'Temperatur (LM75) anzeigen', board: {},
    code: `#include <LiquidCrystal_I2C.h>
#include <esp32CarrierBoard.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup()
{
  lcd.init();
  lm75_init();
  lcd.print("Temperatur:");
}

void loop()
{
  float temp = lm75_read();
  lcd.setCursor(0, 1);
  lcd.print(temp, 1);
  lcd.print("\\337C   ");             // \\337 = Gradzeichen im Display
  delay(500);
}
`,
  },
  {
    id: 'siebenseg', title: '7-Segment: Zähler 0 bis 9', board: { display: '7seg' },
    code: `// Jumper auf „7-Segment“ stellen! Segmente a … g, dp an denselben Pins wie die LED-Leiste.
// Nullaktiv: LOW = Segment leuchtet.

const int seg[] = {9, 10, 14, 4, 33, 15, 13, 32};   // a b c d e f g dp

// Bit 0 = a … Bit 6 = g
const byte ziffer[10] = {
  0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110,
  0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111
};

void zeige(int z)
{
  for (int i = 0; i < 7; i++)
    digitalWrite(seg[i], bitRead(ziffer[z], i) ? LOW : HIGH);
}

void setup()
{
  for (int i = 0; i < 8; i++)
  {
    pinMode(seg[i], OUTPUT);
    digitalWrite(seg[i], HIGH);
  }
}

void loop()
{
  for (int z = 0; z <= 9; z++)
  {
    zeige(z);
    delay(700);
  }
}
`,
  },
  {
    id: 'interrupt', title: 'Interrupt: S3 schaltet LED um', board: { display: 'led' },
    code: `// Jede fallende Flanke an S3 löst die ISR aus.
// Probiere „Taster prellen“ unter der Platine: Dann schaltet die LED manchmal mehrfach.

const int LED = 32;
const int S3  = 19;

volatile bool ledStatus = false;

void IRAM_ATTR toggle_isr()
{
  ledStatus = !ledStatus;
  digitalWrite(LED, ledStatus);
}

void setup()
{
  pinMode(LED, OUTPUT);
  pinMode(S3, INPUT_PULLUP);
  attachInterrupt(S3, toggle_isr, FALLING);
}

void loop() {}
`,
  },
  {
    id: 'stoppuhr', title: 'Stoppuhr mit Hardware-Timer', board: {},
    code: `#include <LiquidCrystal_I2C.h>
#include <esp32CarrierBoard.h>

// S3 = Start/Stopp, S4 = Reset. Der Timer-Interrupt kommt jede Millisekunde.
const int Divider = 80;                // 80 MHz / 80 = 1 MHz → 1 µs je Zählschritt
const unsigned long Alarm = 1000;      // 1000 µs = 1 ms

volatile uint8_t  minuten = 0;
volatile uint8_t  sekunden = 0;
volatile uint16_t millisekunden = 0;

LiquidCrystal_I2C lcd(0x27, 16, 2);
hw_timer_t *timer = NULL;
const int StartButton = 19;            // S3
const int ResetButton = 18;            // S4
bool laeuft;

void IRAM_ATTR timer_isr()
{
  millisekunden++;
  if (millisekunden > 999)
  {
    millisekunden = 0;
    sekunden++;
    if (sekunden > 59) { sekunden = 0; minuten++; }
  }
}

void setup()
{
  lcd.init();
  pinMode(StartButton, INPUT_PULLUP);
  pinMode(ResetButton, INPUT_PULLUP);
  timer = timerBegin(0, Divider, true);
  timerAttachInterrupt(timer, &timer_isr, true);
  timerAlarmWrite(timer, Alarm, true);
}

void loop()
{
  char text[17];
  pinToggle(StartButton, &laeuft);
  if (laeuft) timerAlarmEnable(timer);
  else        timerAlarmDisable(timer);

  if (digitalRead(ResetButton) == PRESS)
  {
    minuten = 0; sekunden = 0; millisekunden = 0;
  }
  sprintf(text, "%02u:%02u:%03u", minuten, sekunden, millisekunden);
  lcd.setCursor(0, 0);
  lcd.print(text);
}
`,
  },
  {
    id: 'serial', title: 'Serial: Zahl → LED-Leiste (binär)', board: { display: 'led' },
    code: `// Im seriellen Monitor eine Zahl 0 … 255 eingeben und senden.

const int led[] = {9, 10, 14, 4, 33, 15, 13, 32};

void setup()
{
  Serial.begin(115200);
  for (int i = 0; i < 8; i++)
  {
    pinMode(led[i], OUTPUT);
    digitalWrite(led[i], HIGH);
  }
  Serial.println("Gib eine Zahl von 0 bis 255 ein:");
}

void loop()
{
  if (Serial.available() > 0)
  {
    byte wert = Serial.parseInt();
    while (Serial.available() > 0) Serial.read();   // Zeilenende verwerfen

    Serial.print(wert);
    Serial.print(" = 0b");
    Serial.println(wert, BIN);
    for (int i = 0; i < 8; i++)
      digitalWrite(led[i], bitRead(wert, i) ? LOW : HIGH);
  }
}
`,
  },
  {
    id: 'pwm', title: 'PWM: LED mit dem Poti dimmen', board: { display: 'led', analog: 'poti' },
    code: `// PWM mit ledc (ESP32-Core 2.x): Kanal 0, 1 kHz, 8 Bit.
// Die LED ist nullaktiv – darum 255 - helligkeit.

const int LED = 32;
const int KANAL = 0;

void setup()
{
  ledcSetup(KANAL, 1000, 8);
  ledcAttachPin(LED, KANAL);
}

void loop()
{
  int helligkeit = analogRead(34) >> 4;   // 0 … 255
  ledcWrite(KANAL, 255 - helligkeit);
  delay(20);
}
`,
  },
  {
    id: 'dimmen', title: 'LCD-Licht mit dem Poti dimmen (GPIO 2)', board: { analog: 'poti', backlight: 'pwm' },
    code: `// Jumper Hintergrundlicht auf „pwm“: GPIO 2 steuert die Helligkeit des LCD.
// Poti drehen → das Display wird heller oder dunkler.

#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);

const int LICHT = 2;
const int KANAL = 1;

void setup()
{
  lcd.init();
  lcd.print("Helligkeit:");
  ledcSetup(KANAL, 5000, 8);      // 5 kHz, 8 Bit
  ledcAttachPin(LICHT, KANAL);
}

void loop()
{
  int wert = analogRead(34) >> 4;   // 0 … 255
  ledcWrite(KANAL, wert);
  lcd.setCursor(0, 1);
  lcd.print(wert * 100 / 255);
  lcd.print(" %   ");
  delay(50);
}
`,
  },
  {
    id: 'ton', title: 'Lautsprecher: Tonleiter', board: {},
    code: `// Der Lautsprecher hängt an GPIO 27. Ton einschalten: 🔊 unter der Platine.

const int SPEAKER = 27;
const int ton[] = {262, 294, 330, 349, 392, 440, 494, 523};   // c d e f g a h c

void setup()
{
  ledcSetup(0, 1000, 8);
  ledcAttachPin(SPEAKER, 0);
}

void loop()
{
  for (int i = 0; i < 8; i++)
  {
    ledcWriteTone(0, ton[i]);
    delay(300);
  }
  ledcWriteTone(0, 0);   // still
  delay(1000);
}
`,
  },
  {
    id: 'starwars', title: 'Lautsprecher: Star-Wars-Thema', board: { speaker: 'on' },
    code: `// Star-Wars-Thema auf dem Lautsprecher (GPIO 27)
// Übersetzt aus MicroPython: tone() statt PWM.freq(), delay() statt time.sleep_ms().
// Ton einschalten: 🔊 unter der Platine. Taster S1 startet das Lied.

#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);    // LC-Display 16 x 2 an I2C-Adresse 0x27

// Frequenzen der Noten in Hz (AS = Ais/B, CS = Cis, DS = Dis, GS = Gis)
#define NOTE_AS4  466
#define NOTE_C5   523
#define NOTE_D5   587
#define NOTE_E5   659
#define NOTE_F5   698
#define NOTE_G5   784
#define NOTE_GS5  831
#define NOTE_A5   880
#define NOTE_AS5  932
#define NOTE_C6  1047
#define NOTE_CS6 1109
#define NOTE_DS6 1245
#define NOTE_F6  1397
#define REST        0   // Pause

const int SPEAKER = 27;
const int S1 = 5;         // Taster S1, nullaktiv

// Je Note: Frequenz und Notenwert (2 = Halbe, 4 = Viertel, 8 = Achtel, 16 = Sechzehntel)
const int melodie[][2] = {
  {NOTE_AS4, 8}, {NOTE_AS4, 8}, {NOTE_AS4, 8}, {NOTE_F5, 2}, {NOTE_C6, 2},
  {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F6, 2}, {NOTE_C6, 4},
  {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F6, 2}, {NOTE_C6, 4},
  {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_AS5, 8}, {NOTE_G5, 2}, {NOTE_C5, 8}, {NOTE_C5, 8}, {NOTE_C5, 8}, {NOTE_F5, 2}, {NOTE_C6, 2},
  {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F6, 2}, {NOTE_C6, 4},
  {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F6, 2}, {NOTE_C6, 4},
  {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_AS5, 8}, {NOTE_G5, 2}, {NOTE_C5, 8}, {NOTE_C5, 16},
  {NOTE_D5, 4}, {NOTE_D5, 8}, {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F5, 8},
  {NOTE_F5, 8}, {NOTE_G5, 8}, {NOTE_A5, 8}, {NOTE_G5, 4}, {NOTE_D5, 8}, {NOTE_E5, 4}, {NOTE_C5, 8}, {NOTE_C5, 16},
  {NOTE_D5, 4}, {NOTE_D5, 8}, {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F5, 8},
  {NOTE_C6, 8}, {NOTE_G5, 16}, {NOTE_G5, 2}, {REST, 8}, {NOTE_C5, 8},
  {NOTE_D5, 4}, {NOTE_D5, 8}, {NOTE_AS5, 8}, {NOTE_A5, 8}, {NOTE_G5, 8}, {NOTE_F5, 8},
  {NOTE_F5, 8}, {NOTE_G5, 8}, {NOTE_A5, 8}, {NOTE_G5, 4}, {NOTE_D5, 8}, {NOTE_E5, 4}, {NOTE_C6, 8}, {NOTE_C6, 16},
  {NOTE_F6, 4}, {NOTE_DS6, 8}, {NOTE_CS6, 4}, {NOTE_C6, 8}, {NOTE_AS5, 4}, {NOTE_GS5, 8}, {NOTE_G5, 4}, {NOTE_F5, 8}, {NOTE_C6, 1}
};
const int ANZAHL = sizeof(melodie) / sizeof(melodie[0]);

void spieleLied()
{
  for (int i = 0; i < ANZAHL; i++)
  {
    int frequenz = melodie[i][0];
    int dauer = 1000 / melodie[i][1];     // Notenlänge in ms

    if (frequenz != REST)
      tone(SPEAKER, frequenz);            // Ton an
    delay(dauer);
    noTone(SPEAKER);                      // Ton aus

    delay(dauer * 3 / 10);                // kurze Pause zwischen den Noten
  }
}

void zeigeStart()
{
  lcd.clear();
  lcd.print("Press S1 to");
  lcd.setCursor(0, 1);
  lcd.print("start melody");
}

void setup()
{
  pinMode(S1, INPUT_PULLUP);
  lcd.init();
  lcd.backlight();
  zeigeStart();
}

void loop()
{
  if (digitalRead(S1) == LOW)             // S1 gedrückt?
  {
    lcd.setCursor(0, 1);
    lcd.print("playing ...     ");
    spieleLied();
    zeigeStart();
  }
}
`,
  },
  {
    id: 'zeichen', title: 'LCD: eigene Zeichen', board: {},
    code: `#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);

byte herz[8] = {
  0b00000,
  0b01010,
  0b11111,
  0b11111,
  0b01110,
  0b00100,
  0b00000,
  0b00000
};

void setup()
{
  lcd.init();
  lcd.createChar(0, herz);
  lcd.setCursor(0, 0);       // nach createChar: Cursor neu setzen!
  lcd.print("Ich ");
  lcd.write(0);
  lcd.print(" ESP32");
}

void loop()
{
  lcd.setCursor(0, 1);
  lcd.print(millis() / 1000);
  lcd.print(" s");
  delay(250);
}
`,
  },
];

export const ESP_DEFAULT_CODE = ESP_EXAMPLES[0].code;
