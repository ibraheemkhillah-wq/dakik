# تفعيل التخزين السحابي لبرنامج دقيق

يستخدم دقيق خدمة **Supabase** (قاعدة بيانات سحابية مجانية للبداية) لحفظ كل البيانات، فتعمل من أي جهاز وتظهر تعديلات كل مستخدم للآخر مباشرة.

## 1. إنشاء المشروع (مرة واحدة)
1. افتح https://supabase.com واضغط **Start your project** وسجّل الدخول (يمكن بحساب GitHub).
2. اضغط **New project**:
   - Name: `dakik`
   - Database Password: كلمة مرور قوية (احفظها عندك)
   - Region: **Central EU (Frankfurt)** — الأقرب لتركيا
3. انتظر دقيقتين حتى يجهز المشروع.

## 2. تجهيز قاعدة البيانات
1. من القائمة الجانبية: **SQL Editor** ← **New query**.
2. انسخ محتوى الملف [`setup.sql`](setup.sql) كاملاً والصقه، ثم اضغط **Run**.

## 3. إنشاء المستخدمين
1. **Authentication** ← **Users** ← **Add user** ← **Create new user**.
2. اكتب البريد وكلمة المرور، وفعّل **Auto Confirm User**. كرر لكل مستخدم.
3. ارجع إلى **SQL Editor** وشغّل هذا الجزء بعد كتابة الإيميلات الحقيقية:
   ```sql
   insert into public.members (user_id)
   select id from auth.users where email in ('email1@example.com', 'email2@example.com')
   on conflict do nothing;
   ```
4. للأمان: **Authentication** ← **Sign In / Providers** ← أوقف **Allow new users to sign up**.

## 4. ربط البرنامج
1. **Project Settings** ← **API** (أو **Data API**):
   - انسخ **Project URL**
   - انسخ المفتاح **anon public** (وليس service_role أبداً)
2. أرسلهما للمطوّر ليضعهما في `js/config.js` فيعمل الربط تلقائياً على كل الأجهزة،
   **أو** افتح البرنامج ← الإعدادات ← التخزين السحابي، والصقهما واضغط **اتصال** (لهذا الجهاز فقط).

## 5. رابط إعادة تعيين كلمة المرور
**Authentication** ← **URL Configuration** ← ضع في **Site URL**:
`https://ibraheemkhillah-wq.github.io/dakik/`

## ملاحظات
- المفتاح **anon** آمن للنشر: لا يستطيع أحد قراءة البيانات إلا بعد تسجيل الدخول بحساب موجود في جدول `members`.
- لا تشارك مفتاح **service_role** مع أحد ولا تضعه في البرنامج.
- إذا انقطع الإنترنت يستمر البرنامج بالعمل ويحفظ التعديلات عند عودة الاتصال.
- يمكنك تنزيل نسخة احتياطية كاملة في أي وقت من الإعدادات.
