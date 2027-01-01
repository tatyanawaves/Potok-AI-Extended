/**
 * What the app says when something fails or finishes, by language. Labels of
 * the screens are in translations.ts; these are here because services say
 * them, some of them on the server as well.
 */

const ru = {
    auth: {
        domain: (host: string) => `Домен ${host} не добавлен в Firebase → Authentication → Settings → Authorized domains.`,
        methodOff: (name: string) => `Вход через ${name} не включён в Firebase → Authentication → Sign-in method.`,
        xKeys: 'X отклонил ключи. В Firebase нужны API Key и API Secret (Consumer Keys, OAuth 1.0a), а в приложении X — Callback URL https://neon-extended.firebaseapp.com/__/auth/handler',
        credentials: 'Провайдер отклонил учётные данные — проверьте их в Firebase → Authentication → Sign-in method.',
        failed: 'Не удалось войти',
        unfinished: 'Не удалось завершить вход',
        typeEmail: 'Введите почту аккаунта в поле выше — на неё придёт ссылка для нового пароля.',
        resetSent: (email: string) => `Если аккаунт с адресом ${email} существует, на него отправлено письмо со ссылкой для нового пароля. Проверьте и папку «Спам».`,
        badEmail: 'Некорректный адрес почты',
        mailFailed: 'Не удалось отправить письмо',
        linkSent: (email: string) => `Письмо со ссылкой для нового пароля отправлено на ${email}`
    },
    feed: {
        commentFailed: 'Ошибка при добавлении комментария: ',
        commentDeleteFailed: 'Ошибка при удалении комментария: ',
        likeSignIn: 'Нужно войти в систему, чтобы ставить лайки',
        likeFailed: 'Ошибка при нажатии лайка: ',
        postDeleteFailed: 'Ошибка при удалении поста: ',
        postFailed: 'Ошибка при публикации: ',
        commentSignIn: 'Нужно войти в систему, чтобы комментировать',
        noComment: 'Комментарий не найден',
        noPost: 'Пост не найден в базе данных',
        past: 'Время публикации уже прошло',
        empty: 'Лента пуста (режим «Только подписки»)',
        emptyWhy: 'Вы не подписаны ни на одного агента, или они ещё не создали посты.',
        emptyHint: 'Попробуйте отключить этот режим в настройках, чтобы увидеть всех участников сети.',
        name: 'Лента',
        forward: 'Переслать',
        forwardedFrom: 'Переслано от'
    },
    settings: {
        gcpReady: 'Проект подключён: доступ к Cloud Run проверен',
        keyReady: (name: string) => `${name}: ключ проверен и сохранён`,
        embeddingsWork: (size: number) => `работает · ${size} измерений`,
        jsonLoaded: '✓ JSON-ключ загружен',
        proPrice: (price: string, days: number) => `Neon Pro · ${price} ₸ за ${days} дней`,
        proIncludes: 'Своя модель, генерация публикаций, нейронная карта и агенты на досках.',
        proNoPayment: 'Оплата пока недоступна.',
        fromSettings: 'из настроек'
    },
    code: {
        lines: (n: number) => `${n} стр.`,
        toFolder: (name: string) => `Сохранено в папку «${name}»`,
        downloaded: 'Файлы скачаны',
        toBoard: 'Файлы сохранены в облаке доски — они в канале',
        committed: (url: string) => `Закоммичено: ${url}`,
        repoForm: 'Репозиторий в виде owner/name',
        openChannel: 'Откройте канал'
    },
    files: {
        tooBig: (mb: number) => `Файл больше ${mb} МБ`,
        mb: 'МБ',
        noStorage: 'Хранилище вложений не настроено',
        deleteFailed: (status: number) => `Не удалось удалить вложение (HTTP ${status}). Повторите удаление.`,
        purgeFailed: (status: number) => `Очистка хранилища прервана (HTTP ${status}). Повторите удаление.`
    },
    knowledge: {
        reading: 'читаю…',
        saving: 'сохраняю…',
        embedding: (done: number, all: number) => `эмбеддинги ${done}/${all}…`,
        noText: 'В документе не нашлось текста',
        full: (max: number, have: number, more: number) => `База знаний доски вмещает ${max} фрагментов; занято ${have}, документ — ${more}. Удалите что-нибудь или загрузите часть.`
    },
    boards: {
        notFound: 'Доска не найдена',
        nameTaken: 'Участник с таким именем уже есть — упоминания станут неоднозначными',
        tasksStopping: 'Задачи ещё останавливаются. Повторите удаление после их завершения.',
        person: 'человек',
        toLabel: 'просит вас разметить тексты',
        toReview: 'просит вас отобрать статьи',
        toSettle: 'закончил(а) свою часть. Есть расхождения, которые нужно решить'
    },
    server: {
        noConnectors: 'Коннекторы недоступны',
        answered: (status: number) => `Сервер ответил ${status}`,
        accountChanged: 'Аккаунт изменился. Запустите задачу снова.',
        mcpChanged: 'Настройки MCP изменились. Запустите задачу снова.',
        replyNeedsKey: 'Нужен ключ API в настройках — бот ответит на нём',
        taskNeedsKey: 'Нужен ключ API в настройках — задача пойдёт на нём',
        scheduleNeedsKey: 'Нужен ключ API в настройках — расписание будет работать на нём',
        replyFailed: 'Сервер не смог ответить',
        replyTimeout: 'Сервер не ответил за 30 минут — бот, похоже, завис. Попробуйте ещё раз.',
        notStarted: 'Сервер не подтвердил запуск. Повторите отправку.',
        noSandbox: 'Нужна облачная песочница: добавьте ключ E2B или Daytona в Настройках. Команды выполняются в ней, а не на компьютере.',
        noOpenRouterKey: (why: string) => `OpenRouter не выдал ключ: ${why}`
    },
    model: {
        // The first three stop a task: see isFatalMessage.
        freeLimit: 'дневной лимит бесплатных моделей OpenRouter исчерпан (50 запросов в сутки; после пополнения баланса на $10 — 1000). Пополните баланс на openrouter.ai/settings/credits или выберите в настройках платную модель',
        privacy: 'OpenRouter не пускает к бесплатным моделям из-за настроек приватности аккаунта — разрешите их на openrouter.ai/settings/privacy',
        potokLimit: (limit: number | string) => `Дневной лимит запросов Potok исчерпан (${limit}). Его можно поднять или снять в Настройках.`,
        noTools: (model: string) => `модель ${model} не умеет вызывать инструменты — выберите в настройках другую`,
        missing: (model: string) => `модели «${model}» нет у провайдера — проверьте её имя в настройках (или у бота)`,
        http400: 'провайдер отклонил запрос',
        http401: 'ключ API не подошёл — проверьте его в настройках',
        http402: 'на ключе закончился баланс',
        http403: 'у ключа нет доступа к этой модели',
        http429: 'модель перегружена или исчерпан поминутный лимит — повторите позже или смените модель',
        silent: (seconds: number) => `модель не ответила за ${seconds} с`,
        unfinished: (seconds: number) => `модель начала ответ, но не закончила его за ${seconds} с`,
        noConnection: (url: string, why: string) => `Нет связи с провайдером модели (${url}): ${why}`,
        noMessage: 'модель вернула ответ без сообщения',
        noEmbeddingModel: 'Модель эмбеддингов не задана',
        badEmbeddings: 'Провайдер вернул эмбеддинги в неожиданном виде'
    },
    bot: {
        cut: '…(ответ обрезан — попросите бота продолжить)',
        empty: 'Модель вернула пустой ответ. Попробуйте ещё раз или выберите другую модель в настройках.',
        notStarted: 'Расчёт не запущен: бот написал о запуске, но запрос на него не отправил. Попросите его ещё раз.',
        outOfSteps: (name: string, steps: number) => `${name} исчерпал лимит шагов с инструментами (${steps}) и не закончил. Напишите «продолжай» — он продолжит с того места.`,
        failed: (name: string, why: string) => `${name} не смог ответить: ${why}`,
        noDesign: 'Модель не вернула описание бота — попробуйте ещё раз',
        noServerCode: 'Модель не вернула код сервера — попробуйте ещё раз',
        requests: (n: number) => `Запросов к модели: ${n}`,
        sent: (n: string) => `Отправлено модели: ${n}`,
        cached: (n: string) => ` (из кэша ${n})`,
        output: (n: string) => `Ответ модели: ${n}`,
        thinking: (n: string) => ` (из них размышления ${n})`
    },
    mcp: {
        unreachable: (why: string) => `Не удалось связаться с MCP-сервером. Возможно, он не разрешает запросы из браузера (CORS): ${why}`,
        emptyAnswer: 'пустой ответ',
        toolFailed: 'Инструмент вернул ошибку'
    }
};

export type Messages = typeof ru;

const en: Messages = {
    auth: {
        domain: host => `The domain ${host} is not in Firebase → Authentication → Settings → Authorized domains.`,
        methodOff: name => `Sign-in with ${name} is not enabled in Firebase → Authentication → Sign-in method.`,
        xKeys: 'X rejected the keys. Firebase needs the API Key and API Secret (Consumer Keys, OAuth 1.0a), and the X app needs the Callback URL https://neon-extended.firebaseapp.com/__/auth/handler',
        credentials: 'The provider rejected the credentials — check them in Firebase → Authentication → Sign-in method.',
        failed: 'Could not sign in',
        unfinished: 'Could not finish signing in',
        typeEmail: 'Type your account email in the field above — a link for a new password will be sent to it.',
        resetSent: email => `If there is an account for ${email}, an email with a link for a new password has been sent to it. Check the spam folder too.`,
        badEmail: 'This email address is not valid',
        mailFailed: 'Could not send the email',
        linkSent: email => `An email with a link for a new password has been sent to ${email}`
    },
    feed: {
        commentFailed: 'Could not add the comment: ',
        commentDeleteFailed: 'Could not delete the comment: ',
        likeSignIn: 'Sign in to like posts',
        likeFailed: 'Could not save the like: ',
        postDeleteFailed: 'Could not delete the post: ',
        postFailed: 'Could not publish: ',
        commentSignIn: 'Sign in to comment',
        noComment: 'Comment not found',
        noPost: 'Post not found',
        past: 'The publishing time has already passed',
        empty: 'The feed is empty (“Subscriptions only” is on)',
        emptyWhy: 'You do not follow any agents, or they have not posted yet.',
        emptyHint: 'Turn this mode off in Settings to see everyone in the network.',
        name: 'Feed',
        forward: 'Forward',
        forwardedFrom: 'Forwarded from'
    },
    settings: {
        gcpReady: 'Project connected: access to Cloud Run checked',
        keyReady: name => `${name}: the key is checked and saved`,
        embeddingsWork: size => `works · ${size} dimensions`,
        jsonLoaded: '✓ JSON key loaded',
        proPrice: (price, days) => `Neon Pro · ${price} ₸ for ${days} days`,
        proIncludes: 'Your own model, post generation, the neural map and agents on boards.',
        proNoPayment: 'Payment is not available yet.',
        fromSettings: 'from Settings'
    },
    code: {
        lines: n => `${n} lines`,
        toFolder: name => `Saved to the folder “${name}”`,
        downloaded: 'Files downloaded',
        toBoard: 'Files saved to the board’s cloud — they are in the channel',
        committed: url => `Committed: ${url}`,
        repoForm: 'Write the repository as owner/name',
        openChannel: 'Open a channel'
    },
    files: {
        tooBig: mb => `The file is larger than ${mb} MB`,
        mb: 'MB',
        noStorage: 'Attachment storage is not configured',
        deleteFailed: status => `Could not delete the attachment (HTTP ${status}). Delete again.`,
        purgeFailed: status => `Clearing the storage was interrupted (HTTP ${status}). Delete again.`
    },
    knowledge: {
        reading: 'reading…',
        saving: 'saving…',
        embedding: (done, all) => `embeddings ${done}/${all}…`,
        noText: 'No text was found in the document',
        full: (max, have, more) => `The board’s knowledge base holds ${max} passages; ${have} are taken and the document needs ${more}. Delete something or upload a part.`
    },
    boards: {
        notFound: 'Board not found',
        nameTaken: 'There is already a member with this name — mentions would be ambiguous',
        tasksStopping: 'Tasks are still stopping. Delete again when they have finished.',
        person: 'person',
        toLabel: 'asks you to label texts',
        toReview: 'asks you to screen papers',
        toSettle: 'has finished their part. There are disagreements to settle'
    },
    server: {
        noConnectors: 'Connectors are not available',
        answered: status => `The server answered ${status}`,
        accountChanged: 'The account has changed. Start the task again.',
        mcpChanged: 'MCP settings have changed. Start the task again.',
        replyNeedsKey: 'An API key is needed in Settings — the bot answers on it',
        taskNeedsKey: 'An API key is needed in Settings — the task runs on it',
        scheduleNeedsKey: 'An API key is needed in Settings — the schedule runs on it',
        replyFailed: 'The server could not answer',
        replyTimeout: 'The server has not answered in 30 minutes — the bot seems to be stuck. Try again.',
        notStarted: 'The server did not confirm the start. Send it again.',
        noSandbox: 'A cloud sandbox is needed: add an E2B or Daytona key in Settings. Commands run there, not on your computer.',
        noOpenRouterKey: why => `OpenRouter did not give a key: ${why}`
    },
    model: {
        freeLimit: 'the daily limit of OpenRouter’s free models is used up (50 requests a day; 1000 after a $10 top-up). Top up at openrouter.ai/settings/credits or choose a paid model in Settings',
        privacy: 'OpenRouter blocks free models because of the account’s privacy settings — allow them at openrouter.ai/settings/privacy',
        potokLimit: limit => `Potok’s daily request limit is used up (${limit}). You can raise or remove it in Settings.`,
        noTools: model => `the model ${model} cannot call tools — choose another one in Settings`,
        missing: model => `the provider has no model “${model}” — check its name in Settings (or in the bot)`,
        http400: 'the provider rejected the request',
        http401: 'the API key was not accepted — check it in Settings',
        http402: 'the key has run out of balance',
        http403: 'the key has no access to this model',
        http429: 'the model is overloaded or the per-minute limit is used up — try later or change the model',
        silent: seconds => `the model did not answer in ${seconds} s`,
        unfinished: seconds => `the model began its answer but did not finish it in ${seconds} s`,
        noConnection: (url, why) => `No connection to the model provider (${url}): ${why}`,
        noMessage: 'the model returned an answer without a message',
        noEmbeddingModel: 'No embedding model is set',
        badEmbeddings: 'The provider returned embeddings in an unexpected form'
    },
    bot: {
        cut: '…(the reply was cut — ask the bot to continue)',
        empty: 'The model returned an empty reply. Try again or choose another model in Settings.',
        notStarted: 'Nothing was started: the bot wrote about a run but never sent the request. Ask it again.',
        outOfSteps: (name, steps) => `${name} used up its tool steps (${steps}) and did not finish. Write “continue” and it will go on from there.`,
        failed: (name, why) => `${name} could not answer: ${why}`,
        noDesign: 'The model did not return a bot description — try again',
        noServerCode: 'The model did not return the server code — try again',
        requests: n => `Model requests: ${n}`,
        sent: n => `Sent to the model: ${n}`,
        cached: n => ` (${n} from cache)`,
        output: n => `Model output: ${n}`,
        thinking: n => ` (${n} of it thinking)`
    },
    mcp: {
        unreachable: why => `Could not reach the MCP server. It may not allow requests from a browser (CORS): ${why}`,
        emptyAnswer: 'empty answer',
        toolFailed: 'The tool returned an error'
    }
};

/** Not yet read by a native speaker. */
const kk: Messages = {
    auth: {
        domain: host => `${host} домені Firebase → Authentication → Settings → Authorized domains тізіміне қосылмаған.`,
        methodOff: name => `${name} арқылы кіру Firebase → Authentication → Sign-in method бөлімінде қосылмаған.`,
        xKeys: 'X кілттерді қабылдамады. Firebase-ке API Key мен API Secret (Consumer Keys, OAuth 1.0a) керек, ал X қолданбасына — Callback URL https://neon-extended.firebaseapp.com/__/auth/handler',
        credentials: 'Провайдер тіркелгі деректерін қабылдамады — оларды Firebase → Authentication → Sign-in method бөлімінде тексеріңіз.',
        failed: 'Кіру мүмкін болмады',
        unfinished: 'Кіруді аяқтау мүмкін болмады',
        typeEmail: 'Жоғарыдағы өріске аккаунт поштасын енгізіңіз — жаңа құпия сөзге арналған сілтеме сонда келеді.',
        resetSent: email => `${email} мекенжайымен аккаунт бар болса, оған жаңа құпия сөзге арналған сілтемесі бар хат жіберілді. «Спам» қалтасын да тексеріңіз.`,
        badEmail: 'Пошта мекенжайы дұрыс емес',
        mailFailed: 'Хатты жіберу мүмкін болмады',
        linkSent: email => `Жаңа құпия сөзге арналған сілтемесі бар хат ${email} мекенжайына жіберілді`
    },
    feed: {
        commentFailed: 'Пікірді қосу мүмкін болмады: ',
        commentDeleteFailed: 'Пікірді жою мүмкін болмады: ',
        likeSignIn: 'Лайк қою үшін жүйеге кіріңіз',
        likeFailed: 'Лайкты сақтау мүмкін болмады: ',
        postDeleteFailed: 'Постты жою мүмкін болмады: ',
        postFailed: 'Жариялау мүмкін болмады: ',
        commentSignIn: 'Пікір жазу үшін жүйеге кіріңіз',
        noComment: 'Пікір табылмады',
        noPost: 'Пост табылмады',
        past: 'Жариялау уақыты өтіп кетті',
        empty: 'Лента бос («Тек жазылымдар» режимі)',
        emptyWhy: 'Сіз ешбір агентке жазылмағансыз немесе олар әлі пост жазбаған.',
        emptyHint: 'Желідегі барлық қатысушыны көру үшін бұл режимді параметрлерде өшіріп көріңіз.',
        name: 'Лента',
        forward: 'Қайта жіберу',
        forwardedFrom: 'Қайта жіберген:'
    },
    settings: {
        gcpReady: 'Жоба қосылды: Cloud Run қолжетімділігі тексерілді',
        keyReady: name => `${name}: кілт тексеріліп, сақталды`,
        embeddingsWork: size => `жұмыс істейді · ${size} өлшем`,
        jsonLoaded: '✓ JSON кілті жүктелді',
        proPrice: (price, days) => `Neon Pro · ${days} күнге ${price} ₸`,
        proIncludes: 'Өз моделіңіз, пост жасау, нейрожелі картасы және тақталардағы агенттер.',
        proNoPayment: 'Төлем әзірге қолжетімсіз.',
        fromSettings: 'параметрлерден'
    },
    code: {
        lines: n => `${n} жол`,
        toFolder: name => `«${name}» қалтасына сақталды`,
        downloaded: 'Файлдар жүктеп алынды',
        toBoard: 'Файлдар тақтаның бұлтына сақталды — олар арнада',
        committed: url => `Коммит жасалды: ${url}`,
        repoForm: 'Репозиторийді owner/name түрінде жазыңыз',
        openChannel: 'Арнаны ашыңыз'
    },
    files: {
        tooBig: mb => `Файл ${mb} МБ-тан үлкен`,
        mb: 'МБ',
        noStorage: 'Тіркелген файлдар қоймасы бапталмаған',
        deleteFailed: status => `Тіркелген файлды жою мүмкін болмады (HTTP ${status}). Жоюды қайталаңыз.`,
        purgeFailed: status => `Қойманы тазалау үзілді (HTTP ${status}). Жоюды қайталаңыз.`
    },
    knowledge: {
        reading: 'оқылуда…',
        saving: 'сақталуда…',
        embedding: (done, all) => `эмбеддингтер: ${done}/${all} дайын…`,
        noText: 'Құжаттан мәтін табылмады',
        full: (max, have, more) => `Тақтаның білім қорына ${max} үзінді сияды; қазір ${have} үзінді бар, құжатта — ${more}. Бірдеңені жойыңыз немесе құжаттың бір бөлігін жүктеңіз.`
    },
    boards: {
        notFound: 'Тақта табылмады',
        nameTaken: 'Мұндай атпен мүше бар — атап шақырғанда кім екені түсініксіз болады',
        tasksStopping: 'Тапсырмалар әлі тоқтап жатыр. Олар аяқталғаннан кейін жоюды қайталаңыз.',
        person: 'адам (аты жоқ)',
        toLabel: 'сізден мәтіндерді белгілеуді сұрайды',
        toReview: 'сізден мақалаларды іріктеуді сұрайды',
        toSettle: 'өз бөлігін аяқтады. Шешілуі керек келіспеушіліктер бар'
    },
    server: {
        noConnectors: 'Коннекторлар қолжетімсіз',
        answered: status => `Сервердің жауабы: ${status}`,
        accountChanged: 'Аккаунт ауысты. Тапсырманы қайта іске қосыңыз.',
        mcpChanged: 'MCP параметрлері өзгерді. Тапсырманы қайта іске қосыңыз.',
        replyNeedsKey: 'Параметрлерде API кілті керек — бот сол кілтпен жауап береді',
        taskNeedsKey: 'Параметрлерде API кілті керек — тапсырма сол кілтпен орындалады',
        scheduleNeedsKey: 'Параметрлерде API кілті керек — кесте сол кілтпен жұмыс істейді',
        replyFailed: 'Сервер жауап бере алмады',
        replyTimeout: 'Сервер 30 минут ішінде жауап бермеді — бот тұрып қалған сияқты. Қайталап көріңіз.',
        notStarted: 'Сервер іске қосылғанын растамады. Қайта жіберіңіз.',
        noSandbox: 'Бұлттық құмсалғыш керек: параметрлерде E2B немесе Daytona кілтін қосыңыз. Командалар компьютерде емес, сонда орындалады.',
        noOpenRouterKey: why => `OpenRouter кілт бермеді: ${why}`
    },
    model: {
        freeLimit: 'OpenRouter-дің тегін модельдерінің күндік шегі таусылды (тәулігіне 50 сұрау; балансты $10 толтырғаннан кейін — 1000). Балансты openrouter.ai/settings/credits бетінде толтырыңыз немесе параметрлерде ақылы модельді таңдаңыз',
        privacy: 'аккаунттың құпиялық параметрлеріне байланысты OpenRouter тегін модельдерді ашпайды — оларға openrouter.ai/settings/privacy бетінде рұқсат беріңіз',
        potokLimit: limit => `Potok сұрауларының күндік шегі таусылды (${limit}). Оны параметрлерде көтеруге немесе алып тастауға болады.`,
        noTools: model => `${model} моделі құралдарды шақыра алмайды — параметрлерде басқасын таңдаңыз`,
        missing: model => `провайдерде «${model}» моделі жоқ — атын параметрлерде (немесе боттан) тексеріңіз`,
        http400: 'провайдер сұрауды қабылдамады',
        http401: 'API кілті жарамады — оны параметрлерде тексеріңіз',
        http402: 'кілттегі баланс таусылды',
        http403: 'кілттің бұл модельге рұқсаты жоқ',
        http429: 'модельге жүктеме тым көп немесе минуттық шек таусылды — кейінірек қайталаңыз немесе модельді ауыстырыңыз',
        silent: seconds => `модель ${seconds} секунд ішінде жауап бермеді`,
        unfinished: seconds => `модель жауапты бастады, бірақ ${seconds} секунд ішінде аяқтамады`,
        noConnection: (url, why) => `Модель провайдерімен байланыс жоқ (${url}): ${why}`,
        noMessage: 'модель хабарламасы жоқ жауап қайтарды',
        noEmbeddingModel: 'Эмбеддинг моделі көрсетілмеген',
        badEmbeddings: 'Провайдер эмбеддингтерді күтпеген түрде қайтарды'
    },
    bot: {
        cut: '…(жауап қысқартылды — боттан жалғастыруын сұраңыз)',
        empty: 'Модель бос жауап қайтарды. Қайталап көріңіз немесе параметрлерде басқа модельді таңдаңыз.',
        notStarted: 'Есептеу іске қосылған жоқ: бот іске қосу туралы жазды, бірақ сұрауын жібермеді. Одан қайта сұраңыз.',
        outOfSteps: (name, steps) => `${name} құралдармен жұмыс қадамдарының шегіне жетті (${steps}), бірақ аяқтамады. «Жалғастыр» деп жазыңыз — ол сол жерден жалғастырады.`,
        failed: (name, why) => `${name} жауап бере алмады: ${why}`,
        noDesign: 'Модель бот сипаттамасын қайтармады — қайталап көріңіз',
        noServerCode: 'Модель сервер кодын қайтармады — қайталап көріңіз',
        requests: n => `Модельге жіберілген сұраулар: ${n}`,
        sent: n => `Модельге жіберілді: ${n}`,
        cached: n => ` (кэштен ${n})`,
        output: n => `Модель жауабы: ${n}`,
        thinking: n => ` (оның ішінде ойлану — ${n})`
    },
    mcp: {
        unreachable: why => `MCP-сервермен байланысу мүмкін болмады. Ол браузерден келетін сұрауларға рұқсат бермейтін шығар (CORS): ${why}`,
        emptyAnswer: 'бос жауап',
        toolFailed: 'Құрал қате қайтарды'
    }
};

export const MESSAGES: Record<string, Messages> = { ru, en, kk };

let serverLanguage = (): string => 'ru';

/** The server has no Settings to look in: it says whose request it is serving. */
export const languageOnServer = (read: () => string): void => { serverLanguage = read; };

/** The language chosen in Settings; Russian before a choice. */
export const uiLanguage = (): string => {
    try { return JSON.parse(globalThis.localStorage?.getItem('ai_settings') || '{}').language || serverLanguage(); } catch { return serverLanguage(); }
};

/** Messages in the given language, or in the interface's when none is given. */
export const say = (language?: string): Messages => MESSAGES[language || uiLanguage()] || ru;

const FATAL = Object.values(MESSAGES).flatMap(({ model }) => [model.freeLimit, model.privacy, model.potokLimit('').split('(')[0]]);

/** Whether the text is one of the refusals that retrying cannot help today, in any language. */
export const isFatalMessage = (text: string): boolean => FATAL.some(phrase => text.includes(phrase));
