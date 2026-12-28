// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/** Turkish, the messages that begin before "N": digits, signs and A to M. One of the parts of `../tr.ts`. */
export const trAtoM: Readonly<Record<string, string>> = {
	" (you)": " (siz)",
	"404 -- Page Not Found": "404 -- Sayfa bulunamadı",
	"A browser or a program": "Bir tarayıcı ya da program",
	"A code from your phone after your password.": "Parolanızdan sonra telefonunuzdan bir kod.",
	"A mailbox must keep an owner.": "Bir posta kutusunun bir sahibi kalmalıdır.",
	"A name has a letter or a number in it, at most {count} characters, and no hidden characters.":
		"Bir adda en az bir harf ya da rakam bulunur; ad en fazla {count} karakterdir ve gizli karakter içermez.",
	"About you": "Hakkınızda",
	"All mailboxes": "Tüm posta kutuları",
	Account: "Hesap",
	"After your password you type a code from your phone.":
		"Parolanızdan sonra telefonunuzdaki kodu yazıyorsunuz.",
	"An AI client opens your mailboxes with a key of its own. Your keys are beside your mail: open a mailbox on a wide screen, then MCP in the panel on the right. There you make a key, see what it opens and revoke it.":
		"Bir yapay zekâ istemcisi posta kutularınızı kendi anahtarıyla açar. Anahtarlarınız postanızın yanındadır: geniş bir ekranda bir posta kutusu açın, sonra sağdaki panelde MCP sekmesine geçin. Orada anahtar oluşturur, neyi açtığını görür ve iptal edersiniz.",
	"An export of {mailbox} for {by} expired and was deleted":
		"{by} için {mailbox} posta kutusunun dışa aktarmasının süresi doldu ve silindi",
	"An export of {mailbox} for {by} failed":
		"{by} için {mailbox} posta kutusunun dışa aktarması başarısız oldu",
	"An export of {mailbox} for {by} is ready, with {count} message":
		"{by} için {mailbox} posta kutusunun dışa aktarması {count} iletiyle hazır",
	"An export of {mailbox} for {by} is ready, with {count} messages":
		"{by} için {mailbox} posta kutusunun dışa aktarması {count} iletiyle hazır",
	"An export of {mailbox} for {by} was deleted":
		"{by} için {mailbox} posta kutusunun dışa aktarması silindi",
	"An owner manages the mailbox, a sender reads and sends, and a reader only reads.":
		"Sahip posta kutusunu yönetir, gönderen okur ve gönderir, okuyucu yalnızca okur.",
	"Confirm it is you to continue.": "Devam etmek için siz olduğunuzu doğrulayın.",
	Devices: "Cihazlar",
	"Each signs you in once, without the app.": "Her biri uygulama olmadan bir kez oturum açar.",
	"Everything offered here is on.": "Burada sunulan her şey açık.",
	"Export deleted": "Dışa aktarma silindi",
	"Export downloaded": "Dışa aktarma indirildi",
	"Export expired": "Dışa aktarmanın süresi doldu",
	"Export failed": "Dışa aktarma başarısız oldu",
	"Export ready": "Dışa aktarma hazır",
	"Export started": "Dışa aktarma başladı",
	"a mailbox": "bir posta kutusu",
	"A passkey signs you in with your device's fingerprint, face or PIN. It works only on this site, so it cannot be given away to a look-alike page, and it needs no code afterwards.":
		"Geçiş anahtarı, cihazınızın parmak izi, yüz tanıma veya PIN'i ile oturum açmanızı sağlar. Yalnızca bu sitede çalışır; bu yüzden benzer görünen bir sayfaya kaptırılamaz ve ardından kod gerektirmez.",
	"a person": "bir kişi",
	"A person whose account is gone": "Hesabı artık olmayan bir kişi",
	"A recovery link for {email}": "{email} için kurtarma bağlantısı",
	"A recovery link works once and for a limited time. Ask the person who gave it to you for a new one.":
		"Kurtarma bağlantısı bir kez ve sınırlı bir süre çalışır. Bağlantıyı size veren kişiden yenisini isteyin.",
	Accepted: "Kabul edildi",
	Administration: "Yönetim",
	Actions: "İşlemler",
	Add: "Ekle",
	"Add a passkey": "Geçiş anahtarı ekle",
	"Add a person": "Kişi ekle",
	"Added {date}": "Eklendi: {date}",
	Address: "Adres",
	"Address prefix": "Adres ön eki",
	Addresses: "Adresler",
	Administrator: "Yönetici",
	"After your password, Podbay asks for a six-digit code from an app on your phone. Recovery codes are the way back in if you lose the phone.":
		"Podbay, parolanızdan sonra telefonunuzdaki bir uygulamanın ürettiği altı haneli kodu ister. Telefonu kaybederseniz geri dönüş yolunuz kurtarma kodlarıdır.",
	"Already set up": "Kurulum zaten yapılmış",
	"An invitation works once and for a limited time. Ask the person who invited you for a new one.":
		"Davet bir kez ve sınırlı bir süre çalışır. Sizi davet eden kişiden yenisini isteyin.",
	"An unexpected error occurred. Please try again.":
		"Beklenmeyen bir hata oluştu. Lütfen yeniden deneyin.",
	"As instance manager": "Kurulum yöneticisi olarak",
	"At least {count} characters.": "En az {count} karakter.",
	"Audit log": "Denetim kaydı",
	"Authenticator app": "Kimlik doğrulama uygulaması",
	"Automatic reply changed": "Otomatik yanıt değiştirildi",
	"Back to mail": "Postaya dön",
	"Back to sign in": "Oturum açmaya dön",
	Cancel: "Vazgeç",
	"Cannot sign in? Ask an owner or an administrator of this instance for a recovery link. If you are the only owner, the person who deployed it can {link}.":
		"Oturum açamıyor musunuz? Bu kurulumun bir sahibinden ya da yöneticisinden kurtarma bağlantısı isteyin. Tek sahip sizseniz, kurulumu yapan kişi {link}.",
	"Change password": "Parolayı değiştir",
	"Change to many conversations taken back": "Birçok yazışmadaki değişiklik geri alındı",
	"Changing it signs you out of every other browser. Keys for programs, your authenticator app and your passkeys stay as they are.":
		"Parolayı değiştirmek diğer tüm tarayıcılardaki oturumunuzu kapatır. Programlar için anahtarlar, kimlik doğrulama uygulamanız ve geçiş anahtarlarınız olduğu gibi kalır.",
	"Choose a new password": "Yeni bir parola seçin",
	"Code from the app": "Uygulamadaki kod",
	"Code from your authenticator app": "Kimlik doğrulama uygulamanızdaki kod",
	"Confirm it is you": "Siz olduğunuzu doğrulayın",
	Continue: "Devam et",
	"Copied!": "Kopyalandı!",
	"Copy the recovery codes": "Kurtarma kodlarını kopyala",
	"Copy the recovery link": "Kurtarma bağlantısını kopyala",
	Create: "Oluştur",
	"Create a mailbox": "Posta kutusu oluştur",
	"Create a mailbox to start sending and receiving emails with your domain.":
		"Alan adınızla e-posta gönderip almaya başlamak için bir posta kutusu oluşturun.",
	"Create a recovery link": "Kurtarma bağlantısı oluştur",
	"Create account": "Hesap oluştur",
	"Create invitation": "Davet oluştur",
	"Create owner": "Sahibi oluştur",
	"Create the first owner. You need the setup token that was set when this instance was deployed.":
		"İlk sahibi oluşturun. Bu kurulum yapılırken belirlenen kurulum anahtarı gerekir.",
	"Current password": "Geçerli parola",
	Delete: "Sil",
	"Delete mailbox": "Posta kutusunu sil",
	"Delete this mailbox": "Bu posta kutusunu sil",
	"Delete this mailbox?": "Bu posta kutusu silinsin mi?",
	Details: "Ayrıntılar",
	Directory: "Dizin",
	"Display Name (optional)": "Görünen ad (isteğe bağlı)",
	Domain: "Alan adı",
	"Each invitation is a link that works once, until the date beside it.":
		"Her davet, yanındaki tarihe kadar bir kez çalışan bir bağlantıdır.",
	Email: "E-posta",
	"Email Address": "E-posta adresi",
	End: "Sonlandır",
	"End all other sessions": "Diğer tüm oturumları sonlandır",
	"End the session of {device}": "{device} oturumunu sonlandır",
	"Every browser that is signed in to your account. End one you do not recognise, then change your password.":
		"Hesabınızda oturumu açık olan her tarayıcı. Tanımadığınız birini sonlandırın, ardından parolanızı değiştirin.",
	"Every kind": "Tüm türler",
	"Every mailbox": "Tüm posta kutuları",
	Everyone: "Herkes",
	Expired: "Süresi doldu",
	"Failed to create mailbox": "Posta kutusu oluşturulamadı",
	"Failed to delete mailbox": "Posta kutusu silinemedi",
	"Filters changed": "Filtreler değiştirildi",
	"For example: laptop": "Örneğin: dizüstü bilgisayar",
	"For the person who deployed this instance. It needs the setup token, the secret named {secret} on the deployment, and makes a one-time link that lets an owner choose a new password.":
		"Bu kurulumu yapan kişi içindir. Kurulum anahtarını, yani dağıtımdaki {secret} adlı gizli değeri ister ve bir sahibin yeni parola seçmesini sağlayan tek kullanımlık bir bağlantı oluşturur.",
	"For {email}. This signs you out everywhere and removes your authenticator app, passkeys and keys, so only the new password opens the account.":
		"{email} için. Bu işlem her yerde oturumunuzu kapatır; kimlik doğrulama uygulamanızı, geçiş anahtarlarınızı ve anahtarlarınızı kaldırır. Böylece hesabı yalnızca yeni parola açar.",
	"Give this link to {email} yourself, by a channel you trust. It works once, until {date}, and is shown only now. Using it ends their sessions and removes their authenticator app, passkeys and keys.":
		"Bu bağlantıyı {email} adresinin sahibine, güvendiğiniz bir kanaldan kendiniz iletin. {date} tarihine kadar, bir kez çalışır ve yalnızca şimdi gösterilir. Kullanıldığında kişinin oturumları sonlanır; kimlik doğrulama uygulaması, geçiş anahtarları ve anahtarları kaldırılır.",
	"Given by whoever manages the instance.": "Kurulumu yönetenler verir.",
	"Go Home": "Ana sayfaya git",
	"Go to sign in": "Oturum açmaya git",
	"Hide the menu": "Menüyü gizle",
	History: "Geçmiş",
	Home: "Ana sayfa",
	"How you sign in, and how you come back if you lose a phone or forget a password.":
		"Nasıl oturum açtığınız ve telefonunuzu kaybeder ya da parolanızı unutursanız nasıl geri döneceğiniz.",
	"I have saved them": "Kaydettim",
	"Images always shown for a sender": "Bir gönderenin görselleri her zaman gösterilecek",
	"Images no longer always shown for a sender":
		"Bir gönderenin görselleri artık her zaman gösterilmeyecek",
	Info: "Bilgi",
	"Instance set up": "Kurulum yapıldı",
	"Invitation accepted": "Davet kabul edildi",
	"Invitation made": "Davet oluşturuldu",
	"Invitation withdrawn": "Davet geri çekildi",
	Invitations: "Davetler",
	"Invitations waiting": "Bekleyen davetler",
	"Invite a person": "Kişi davet et",
	Invited: "Davet edilen",
	"It says who you are to others and to the sign-in page, so it cannot be changed here.":
		"Başkaları ve oturum açma sayfası sizi bununla tanır; bu yüzden buradan değiştirilemez.",
	"Join Podbay": "Podbay'e katılın",
	"Key made": "Anahtar oluşturuldu",
	"Key revoked": "Anahtar iptal edildi",
	"Keys for programs": "Programlar için anahtarlar",
	Kind: "Tür",
	"Known addresses forgotten": "Bilinen adresler unutuldu",
	"Language and appearance": "Dil ve görünüm",
	"Links not used yet": "Henüz kullanılmamış bağlantılar",
	Mailbox: "Posta kutusu",
	"Mailbox created": "Posta kutusu oluşturuldu",
	"Mailbox created successfully!": "Posta kutusu oluşturuldu!",
	"Mailbox deleted": "Posta kutusu silindi",
	"Mailbox settings changed": "Posta kutusu ayarları değiştirildi",
	Mailboxes: "Posta kutuları",
	"Mailboxes in Administration": "Yönetim'deki posta kutuları",
	"Manage your account": "Hesabınızı yönetin",
	"Many conversations changed": "Birçok yazışma değiştirildi",
	Member: "Üye",
	"Member added or changed": "Üye eklendi ya da değiştirildi",
	"Member removed": "Üye çıkarıldı",
	Members: "Üyeler",
	"a person whose account is gone": "hesabı artık olmayan bir kişi",
	"added {date}": "{date} tarihinde eklendi",
	"added {date} by themselves": "{date} tarihinde kendisi ekledi",
	"added {date} by {who}": "{date} tarihinde {who} ekledi",
	info: "bilgi",
	"make one with the setup token": "kurulum anahtarıyla bir bağlantı oluşturabilir",
	"Message reported as phishing": "İleti kimlik avı olarak bildirildi",
	"A mailbox's figures are shown to its members. You are not a member of this one.":
		"Bir posta kutusunun rakamları üyelerine gösterilir. Bu posta kutusunun üyesi değilsiniz.",
	"Activity of the instance": "Kurulumun etkinliği",
	Changes: "Değişiklikler",
	"Changes to people, invitations, members, keys, recovery links and mailboxes in the last 30 days, by day (UTC). What is done inside a mailbox is not counted here.":
		"Son 30 günde kişilere, davetlere, üyelere, anahtarlara, kurtarma bağlantılarına ve posta kutularına yapılan değişiklikler, günlere göre (UTC). Bir posta kutusunun içinde yapılanlar burada sayılmaz.",
	"Changes to the instance each day of the last 30 days":
		"Son 30 günün her gününde kurulumda yapılan değişiklikler",
	Figures: "Rakamlar",
	"In the last 30 days": "Son 30 günde",
	"In the last 30 days, {count} of them an automatic reply":
		"Son 30 günde; {count} tanesi otomatik yanıt",
	"In the last 30 days, {count} of them automatic replies":
		"Son 30 günde; {count} tanesi otomatik yanıt",
	"Mail of your mailboxes": "Posta kutularınızın postası",
	"Messages received and sent each day of the last 30 days":
		"Son 30 günün her gününde gelen ve gönderilen iletiler",
	"An owner or an administrator then sets up an authenticator app again before anything else: until it is on, nothing else is open to them.":
		"Bir sahip ya da yönetici bundan sonra her şeyden önce yeniden bir kimlik doğrulama uygulaması kurar: uygulama açılana kadar ona başka hiçbir şey açık değildir.",
	"A link to choose a new password works once, for 30 minutes, and a newer one replaces it. Ask for a new one.":
		"Yeni bir parola seçme bağlantısı bir kez ve 30 dakika boyunca çalışır; daha yenisi onun yerini alır. Yeni bir tane isteyin.",
	"A link to choose a new password was mailed to the recovery address of {person}":
		"{person} kişisinin kurtarma adresine yeni bir parola seçme bağlantısı gönderildi",
	"A recovery address must be outside Podbay. Give an address at another provider.":
		"Kurtarma adresi Podbay'in dışında olmalıdır. Başka bir sağlayıcıdaki bir adresi verin.",
	"An address outside Podbay": "Podbay dışında bir adres",
	"An address outside Podbay, at another provider. If you forget your password, a link to choose a new one is mailed there. It does not replace your second step.":
		"Başka bir sağlayıcıda, Podbay dışında bir adres. Parolanızı unutursanız yeni bir parola seçme bağlantısı oraya gönderilir. İkinci adımınızın yerini tutmaz.",
	"Ask for a new link": "Yeni bir bağlantı iste",
	Change: "Değiştir",
	"Code from the mail": "E-postadaki kod",
	"Every browser was signed out. Sign in with the new password; your authenticator app, passkeys and keys are as they were.":
		"Tüm tarayıcılarda oturum kapatıldı. Yeni parolayla oturum açın; kimlik doğrulama uygulamanız, geçiş anahtarlarınız ve anahtarlarınız olduğu gibi duruyor.",
	"Forgot your password?": "Parolanızı mı unuttunuz?",
	"Give the address you sign in with. A link to choose a new password is mailed to the recovery address of the account, if it has one.":
		"Oturum açtığınız adresi verin. Hesabın bir kurtarma adresi varsa, yeni bir parola seçme bağlantısı oraya gönderilir.",
	"If that address signs in to an account here, and the account has a proved recovery address, a link to choose a new password is on its way there. It works once, for 30 minutes.":
		"Bu adres buradaki bir hesabın oturum açma adresiyse ve hesabın kanıtlanmış bir kurtarma adresi varsa, yeni bir parola seçme bağlantısı oraya gönderiliyor. Bağlantı bir kez ve 30 dakika boyunca çalışır.",
	"Link to choose a password mailed": "Parola seçme bağlantısı gönderildi",
	"Look in your other mailbox": "Diğer posta kutunuza bakın",
	"Mail a code": "Kod gönder",
	"Mail a new code": "Yeni kod gönder",
	"Mail me a link": "Bana bağlantı gönder",
	"Mail to this address was refused. Prove it again, or give another address: until then no link can reach you.":
		"Bu adrese gönderilen posta reddedildi. Adresi yeniden kanıtlayın ya da başka bir adres verin: o zamana kadar size hiçbir bağlantı ulaşamaz.",
	"Its domain is one this instance was set up to take mail for.":
		"Alan adı, bu kurulumun posta almak üzere ayarlandığı alan adlarından biri.",
	"Its domain is not one this instance was set up to take mail for.":
		"Alan adı, bu kurulumun posta almak üzere ayarlandığı alan adlarından biri değil.",
	"Mail last arrived for it on {date}.": "Bu adrese en son {date} tarihinde posta geldi.",
	"A message last left from it on {date}.":
		"Bu adresten en son {date} tarihinde bir ileti gönderildi.",
	"Address added": "Adres eklendi",
	"Mail sent to it afterwards is refused. What arrived through it stays in the mailbox, and a message waiting to be sent from it is not sent.":
		"Bundan sonra bu adrese gönderilen posta reddedilir. Bu adres üzerinden gelenler posta kutusunda kalır; bu adresten gönderilmeyi bekleyen ileti gönderilmez.",
	"Mail sent to any of these addresses is filed in this mailbox, and its members can write from each of them. An address added here receives mail only once the platform sends that mail to Podbay: a catch-all of its domain, or a rule for the address, which whoever deploys this instance makes.":
		"Bu adreslerden herhangi birine gönderilen posta bu posta kutusuna konur ve kutunun üyeleri her birinden yazabilir. Burada eklenen bir adrese posta ancak platform o postayı Podbay'e gönderdiğinde gelir: alan adının tüm adreslerini yakalayan bir kuralla ya da adres için bir kuralla. Bu kuralı kurulumu yayına alan kişi oluşturur.",
	"Add an address": "Adres ekle",
	"At most {limit} addresses besides its own. An address can belong to one mailbox only.":
		"Kendi adresi dışında en çok {limit} adres. Bir adres yalnızca bir posta kutusuna ait olabilir.",
	"Every change to who has access and to the addresses of the mailbox, newest first. It cannot be edited.":
		"Kimin erişimi olduğuna ve posta kutusunun adreslerine ilişkin her değişiklik, en yenisi en üstte. Düzenlenemez.",
	"Address given to a mailbox": "Posta kutusuna adres verildi",
	"Address taken from a mailbox": "Posta kutusundan adres alındı",
	"an address": "bir adres",
	"Mail reaches it only once the platform sends it to Podbay, by a catch-all of its domain or a rule for this address.":
		"Posta bu adrese ancak platform onu Podbay'e gönderdiğinde ulaşır: alan adının tüm adreslerini yakalayan bir kuralla ya da bu adres için bir kuralla.",
	"How large the text and the search index of one mailbox may grow; files and messages as they arrived are kept in the storage bucket (R2) and do not count. It depends on the plan of the Cloudflare account this instance runs in, which Podbay cannot read. A mailbox warns its members at 80%, refuses new mail at 95% and refuses new drafts and messages at 98%.":
		"Bir posta kutusunun metninin ve arama dizininin ne kadar büyüyebileceği; dosyalar ve geldiği haliyle iletiler depolama alanında (R2) tutulur ve sayılmaz. Bu, kurulumun çalıştığı Cloudflare hesabının planına bağlıdır ve Podbay bunu okuyamaz. Posta kutusu %80'de üyelerini uyarır, %95'te yeni postayı reddeder, %98'de yeni taslakları ve iletileri reddeder.",
	Instance: "Kurulum",
	"{mailbox} has no owner: nobody manages its settings.":
		"{mailbox} kutusunun sahibi yok: ayarlarını yöneten kimse yok.",
	"Choose the plan": "Planı seç",
	"{count} mailbox has no owner: nobody manages its settings.":
		"{count} posta kutusunun sahibi yok: ayarlarını yöneten kimse yok.",
	"{count} mailboxes have no owner: nobody manages their settings.":
		"{count} posta kutusunun sahibi yok: ayarlarını yöneten kimse yok.",
	"{count} invitations wait to be used. The first runs out on {date}.":
		"{count} davet kullanılmayı bekliyor. İlkinin süresi {date} tarihinde doluyor.",
	"Danger area": "Tehlikeli alan",
	"Every state": "Tüm durumlar",
	"Every role": "Tüm roller",
	"Copy the address": "Adresi kopyala",
	"Invite again": "Yeniden davet et",
	"{count} invitation": "{count} davet",
	"{count} invitations": "{count} davet",
	"Clear filters": "Filtreleri temizle",
	"Actions for {name}": "{name} için işlemler",
	"{shown} of {all}": "{shown} / {all}",
	"Manage the members": "Üyeleri yönet",
	"It has no members: nobody can read its mail.": "Üyesi yok: postasını kimse okuyamaz.",
	Aliases: "Takma adresler",
	"How full it is, its figures and its mail are shown to its members only.":
		"Ne kadar dolu olduğu, rakamları ve postası yalnızca üyelerine gösterilir.",
	"and {count} more": "ve {count} kişi daha",
	"{count} alias": "{count} takma adres",
	"{count} aliases": "{count} takma adres",
	"A recovery link lets a person who cannot sign in choose a new password. Make one only when you are sure who is asking.":
		"Kurtarma bağlantısı, oturum açamayan bir kişinin yeni parola seçmesini sağlar. Yalnızca kimin istediğinden emin olduğunuzda oluşturun.",
	"Create the link": "Bağlantıyı oluştur",
	"Manages the instance, and invites administrators.": "Kurulumu yönetir ve yönetici davet eder.",
	"Manages the instance: people, mailboxes and settings.":
		"Kurulumu yönetir: kişiler, posta kutuları ve ayarlar.",
	"If they cannot sign in any more, make them a recovery link.":
		"Artık oturum açamıyorsa ona bir kurtarma bağlantısı oluşturun.",
	Close: "Kapat",
	"Go to a page, a person or a mailbox": "Bir sayfaya, kişiye ya da posta kutusuna git",
	"{count} result": "{count} sonuç",
	"{count} results": "{count} sonuç",
	"{count} waiting": "{count} bekliyor",
	"{count} entry": "{count} kayıt",
	"{count} entries": "{count} kayıt",
	"Copy the invitation link": "Davet bağlantısını kopyala",
	Done: "Bitti",
	"Invite another person": "Başka birini davet et",
	"Any owner": "Sahibi fark etmez",
	"{count} mailbox": "{count} posta kutusu",
	"{count} mailboxes": "{count} posta kutusu",
	"Address copied": "Adres kopyalandı",
	"Everyone with an account on this instance.": "Bu kurulumda hesabı olan herkes.",
	"Mailboxes they own": "Sahibi olduğu kutular",
	"{count} person": "{count} kişi",
	"{count} people": "{count} kişi",
	Domains: "Alan adları",
	Assistant: "Asistan",
	"A model that reads mail and drafts answers. Off unless it is switched on where the instance is deployed.":
		"Postayı okuyup yanıt taslağı yazan bir model. Kurulumun yayına alındığı yerde açılmadıkça kapalıdır.",
	"Access for programs (MCP)": "Programların erişimi (MCP)",
	"Missing. With one, you can choose a new password by yourself if you forget it.":
		"Eksik. Eklerseniz parolanızı unuttuğunuzda yenisini kendiniz seçebilirsiniz.",
	"Missing. With one, you sign in with your fingerprint, face or PIN.":
		"Eksik. Eklerseniz parmak iziniz, yüzünüz ya da PIN ile oturum açarsınız.",
	"Missing. Your password alone opens your account.":
		"Eksik. Hesabınızı yalnızca parolanız açıyor.",
};
