"""邻里社区演示数据（A，D-118）：小区居民发的帖子（7 个话题）、求助（各状态都有）、评论、点赞收藏、私信、感谢积分。

照片从 DEMO_PHOTOS_DIR 读（不进仓库，测试服务器上放好，见 docs/deploy.md）；目录不在时只灌不需要照片的求助，
帖子（必须配图）不灌。已有库补灌：`python -m app.seed.nearby`（两个域一起）。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DEMO_PHOTOS_DIR, has_demo_photos
from ..models.community import (
    CommunityComment,
    CommunityHelpOffer,
    CommunityImage,
    CommunityMessage,
    CommunityPointLog,
    CommunityPost,
    CommunityReaction,
)
from ..models.houses import Resident
from ..rules.community import THANKS_POINTS
from ..services import community, photos

REQUIRES = ("houses",)

# 帖子：话题、标题、正文、照片（DEMO_PHOTOS_DIR 里的文件名，不带 .jpg）、几天前、点赞数。
# 第一条起前两条是演示居民（居民 1）自己发的。
NOTES = [
    (
        "life",
        "楼下银杏全黄了，今年特别好看",
        "早上送孩子出门顺手拍的，阳光一照金灿灿。再过一周叶子就要落完了，想拍照的邻居抓紧～",
        ["daily-ginkgo-0", "daily-laundry-1"],
        1,
        86,
    ),
    (
        "food",
        "复刻了外婆的莲藕排骨汤",
        "粉藕是在小区门口菜场买的，炖了三个小时，藕一夹就断丝。配方：排骨焯水，姜两片，藕切滚刀块，小火慢炖，最后放盐。",
        ["food-lotus-soup-0", "food-lotus-soup-2", "food-table-0"],
        2,
        132,
    ),
    (
        "life",
        "傍晚的晚霞绝了",
        "下班回来一抬头，整片天都是粉的，站在楼下看了好久。",
        ["daily-sunset-0", "daily-sunset-3"],
        0,
        218,
    ),
    (
        "life",
        "小区里的长椅终于修好了",
        "之前坏了一条腿，物业这周换了新的。下午好多老人在这边晒太阳聊天，挺好。",
        ["daily-bench-0"],
        3,
        64,
    ),
    (
        "pet",
        "这只橘猫又霸占我的电动车",
        "每天下午准时出现，赶都赶不走，干脆给它垫了个坐垫。有知道是谁家的吗？",
        ["daily-cat-bike-1", "daily-cat-bike-3"],
        1,
        305,
    ),
    (
        "kids",
        "女儿第一次自己滑滑板车",
        "练了一个周末，终于不用扶了！小区里路平，适合小朋友练。",
        ["kids-scooter-0", "kids-scooter-2"],
        2,
        147,
    ),
    (
        "kids",
        "幼儿园画的「我的家」",
        "画了爸爸妈妈和外婆，还有楼下的大树。孩子说房子是彩虹色的，因为家里很开心。",
        ["kids-drawing-1", "kids-drawing-3"],
        4,
        96,
    ),
    (
        "kids",
        "沙坑又成了孩子们的乐园",
        "周末下午一堆小朋友在玩，家长们在旁边聊天。建议物业再添点沙子～",
        ["kids-sandbox-0", "kids-sandbox-2"],
        5,
        58,
    ),
    (
        "kids",
        "三岁生日快乐",
        "在家简单过了个生日，蛋糕是小区门口那家烘焙店订的，奶油不腻，推荐。",
        ["kids-birthday-1", "kids-birthday-0"],
        6,
        173,
    ),
    (
        "food",
        "过早还是得吃热干面",
        "芝麻酱要多，萝卜丁不能少。自己在家拌的，比外面差一点点，但胜在干净。",
        ["food-reganmian-0", "food-reganmian-2"],
        1,
        211,
    ),
    (
        "food",
        "清蒸鲈鱼，零失败做法",
        "鱼两面划刀，铺姜丝葱段，水开后蒸 8 分钟，倒掉蒸出的水，淋蒸鱼豉油和热油。",
        ["food-fish-1", "food-fish-2"],
        3,
        88,
    ),
    (
        "food",
        "周末全家一起包饺子",
        "猪肉白菜馅，孩子负责捏奇形怪状的。冻了两袋，够吃一周。",
        ["food-dumplings-0", "food-dumplings-1"],
        7,
        121,
    ),
    (
        "pet",
        "我家柯基穿上新衣服了",
        "降温了给它买了件小红衣服，下楼遛弯被好多人夸。",
        ["pet-corgi-0", "pet-corgi-2"],
        2,
        264,
    ),
    ("pet", "萨摩耶在单元门口等我下班", "每天这个点它都知道我要回来，蹲在门口一动不动。", ["pet-samoyed-1"], 4, 198),
    (
        "pet",
        "捡到一只小奶猫，求领养",
        "在 2 单元楼下纸箱里发现的，已经带去打了疫苗，很亲人。有意领养的邻居评论区说一下。",
        ["pet-kitten-0", "pet-kitten-3"],
        0,
        156,
    ),
    (
        "pet",
        "猫主子晒太阳的样子",
        "窗台是它的专属位置，一晒就是一下午。",
        ["pet-orange-cat-2", "pet-orange-cat-0"],
        6,
        133,
    ),
    (
        "idle",
        "送婴儿推车，可坐可躺",
        "孩子大了用不上，八成新，能折叠，可以放进后备箱。免费送，自提。",
        ["idle-stroller-0", "idle-stroller-2"],
        3,
        41,
    ),
    ("idle", "实木书架转让，50 元", "搬家带不走，五层，很结实。在 1 单元，晚上可以来看。", ["idle-bookshelf-1"], 5, 27),
    (
        "idle",
        "儿童自行车，带辅助轮",
        "适合 3～6 岁，粉色，轮胎刚打过气。30 元或者换绘本都行。",
        ["idle-kid-bike-0", "idle-kid-bike-3"],
        8,
        35,
    ),
    (
        "idle",
        "九成新电饭煲，送有需要的",
        "换了个大的，这个 3 升的还很好用，内胆没掉涂层。",
        ["idle-rice-cooker-2"],
        2,
        19,
    ),
    (
        "home",
        "老房翻新三个月，终于住进来了",
        "80 年代的老房子，水电全换了，墙面刷了奶咖色。预算控制在 12 万，有问题评论区问我。",
        ["home-living-0", "home-kitchen-0", "home-balcony-0", "home-bathroom-0"],
        9,
        342,
    ),
    (
        "home",
        "小厨房也能很好用",
        "一字型改成 L 型，多出一个台面。吊柜做到顶，杂物全收进去了。",
        ["home-kitchen-1", "home-kitchen-2"],
        6,
        167,
    ),
    (
        "home",
        "阳台改成了读书角",
        "洗衣机挪到卫生间，阳台放了一张单人沙发和书架，周末在这里看书很舒服。",
        ["home-balcony-1", "home-balcony-2"],
        10,
        189,
    ),
    (
        "sport",
        "晚上的广场舞队欢迎新人",
        "每晚 7 点半在小区中心广场，跳半小时，动作不难，阿姨们都很热情。",
        ["sport-dance-0", "sport-dance-1"],
        1,
        77,
    ),
    (
        "sport",
        "约羽毛球，周末上午",
        "两栋楼中间那块空地没风的时候很合适，水平一般，图个开心。",
        ["sport-badminton-1"],
        4,
        45,
    ),
    (
        "sport",
        "江滩晨跑打卡第 30 天",
        "从小区出发跑到江滩来回 6 公里，早上空气特别好。一起跑的邻居可以组个群。",
        ["sport-jogging-0", "sport-jogging-3"],
        3,
        112,
    ),
    ("sport", "乒乓球台前的老哥们", "楼下的乒乓球台每天早上都有人，几位大爷水平真不低。", ["sport-pingpong-1"], 7, 68),
    (
        "life",
        "晾衣服的好天气",
        "连着阴了一周，今天终于出太阳了，各家阳台都挂满了。",
        ["daily-laundry-0", "daily-laundry-3"],
        2,
        52,
    ),
    (
        "food",
        "门口新开的牛肉面馆试了",
        "牛肉给得多，汤是熬的不是兑的，18 块一碗，值。",
        ["breakfast-beef-noodle-0"],
        0,
        94,
    ),
    (
        "life",
        "秋天的小区真的很出片",
        "随手拍了几张，大家看看哪张好看。",
        ["daily-ginkgo-0", "daily-bench-1", "daily-sunset-1"],
        5,
        126,
    ),
]

# 求助：分类、标题、正文、状态、几小时前、照片
HELPS = [
    ("borrow", "谁家有人字梯借用一下", "家里卫生间灯泡坏了，够不着。用半小时就还，在 1 栋 2 单元。", "open", 2, []),
    (
        "pickup",
        "下午帮忙收个快递",
        "下午要去医院复查，有个生鲜快递 3 点左右到，哪位邻居在家能帮忙收一下放冰箱？",
        "taken",
        5,
        [],
    ),
    (
        "errand",
        "附近哪里能配老式门钥匙",
        "家里老人的钥匙丢了，是那种老式十字钥匙，小区附近有地方配吗？",
        "solved",
        30,
        [],
    ),
    (
        "errand",
        "周六上午搬个书柜下楼",
        "书柜送人了，要从 5 楼搬到楼下，一个人搬不动，请两位邻居搭把手，请喝奶茶！",
        "open",
        8,
        ["idle-bookshelf-0"],
    ),
    (
        "lost",
        "捡到一串钥匙，失主联系",
        "今早在 2 单元门口捡到一串钥匙，挂着一个小熊挂件，已交给物业前台。",
        "solved",
        20,
        [],
    ),
    ("borrow", "借个电钻打两个孔", "想装个置物架，家里没电钻，借用十分钟，用完马上还。", "taken", 26, []),
    ("errand", "孩子明年上小学，学区怎么查", "第一次办，不知道要准备哪些材料，有经验的家长指点一下。", "open", 12, []),
    (
        "errand",
        "陪老人去社区医院测血压",
        "我上班走不开，家里老人每周要去测一次血压，有时间的邻居能陪一下吗？可以付报酬。",
        "open",
        4,
        [],
    ),
    (
        "lost",
        "寻猫：橘色，戴红色项圈",
        "昨晚从 3 楼窗户跑出去的，叫「橘子」，很胆小，看到的邻居告诉我一声，谢谢！",
        "open",
        15,
        ["pet-orange-cat-1"],
    ),
    (
        "pickup",
        "帮忙从药房带一盒药",
        "腿脚不方便下楼，想请路过社区药房的邻居帮带一盒降压药，钱微信转你。",
        "solved",
        50,
        [],
    ),
    ("borrow", "有没有打气筒", "孩子自行车没气了，借打气筒用一下。", "solved", 70, []),
    ("other", "有人知道楼下停水到几点吗", "刚回来发现没水，物业电话占线。", "closed", 40, []),
    ("errand", "推荐靠谱的家电维修师傅", "洗衣机脱水的时候响声很大，想找人上门看看，大家有推荐的吗？", "open", 9, []),
    ("errand", "帮忙看一下孩子半小时", "临时要去趟银行，孩子 6 岁，很乖，就在我家或者楼下玩。", "closed", 60, []),
]

COMMENTS = {
    "life": ["拍得真好看", "这是几栋楼下？我也去拍", "住了十年第一次觉得小区这么好看", "同感，今年的秋天特别舒服"],
    "kids": ["好可爱", "我家也是这么大，可以约着一起玩", "孩子真棒！", "蛋糕是哪家订的？"],
    "food": ["看饿了", "求详细做法", "藕是哪个摊位买的？", "明天就照着做", "这一碗多少钱"],
    "pet": ["太可爱了", "想摸", "我家猫也喜欢这样", "可以领养吗，私信你", "好乖"],
    "idle": ["还在吗？想要", "我在 2 单元，晚上过去看", "已私信", "太实在了"],
    "home": ["预算好良心", "墙面颜色好看，什么色号", "求装修师傅联系方式", "收藏了，明年也要翻新"],
    "sport": ["算我一个", "几点开始？", "早上几点跑", "我妈天天去跳"],
}
MESSAGES = [
    "你好，我在家，可以帮你",
    "太好了，谢谢！几点方便？",
    "我半小时后下楼",
    "好的，我在楼下等你",
]


def _photo(db: Session, name: str):
    path = DEMO_PHOTOS_DIR / f"{name}.jpg"
    return photos.from_bytes(db, community.SERVICE, path.read_bytes(), path.name, "system:seed")


def _post(db: Session, post: CommunityPost, names: list[str]) -> None:
    db.add(post)
    db.flush()
    for sort, name in enumerate(names):
        p = _photo(db, name)
        db.add(
            CommunityImage(
                post_id=post.id, file_id=p.large.id, thumb_id=p.thumb.id, width=p.width, height=p.height, sort=sort
            )
        )


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    if len(residents) < 12:
        return
    me, others = residents[0], residents[1:]
    community.profiles(db, residents)
    with_photos = has_demo_photos(DEMO_PHOTOS_DIR)

    if with_photos:
        for i, (topic, title, body, names, days, likes) in enumerate(NOTES):
            author = me if i < 2 else rng.choice(others)
            when = now - timedelta(days=days, hours=rng.randint(0, 20), minutes=rng.randint(0, 59))
            post = CommunityPost(
                kind="note",
                resident_id=author.id,
                title=title,
                body=body,
                topic=topic,
                image_check="ok",
                created_at=when,
            )
            _post(db, post, names)
            fans = rng.sample(others, min(likes, len(others)))
            post.like_count = len(fans)
            for r in fans:
                db.add(CommunityReaction(post_id=post.id, resident_id=r.id, kind="like"))
            favs = rng.sample(others, rng.randint(2, 10))
            post.fav_count = len(favs)
            for r in favs:
                db.add(CommunityReaction(post_id=post.id, resident_id=r.id, kind="fav"))
            words = rng.sample(COMMENTS[topic], rng.randint(1, len(COMMENTS[topic])))
            for k, text in enumerate(words):
                who = rng.choice(others)
                c = CommunityComment(
                    post_id=post.id, resident_id=who.id, body=text, created_at=when + timedelta(minutes=20 + k * 37)
                )
                db.add(c)
                db.flush()
                if k == 0 and rng.random() < 0.5:
                    db.add(
                        CommunityComment(
                            post_id=post.id,
                            resident_id=author.id,
                            reply_to=c.id,
                            body="谢谢～",
                            created_at=when + timedelta(minutes=90),
                        )
                    )
                    post.comment_count += 1
            post.comment_count += len(words)

    for i, (kind, title, body, status, hours, names) in enumerate(HELPS):
        if names and not with_photos:
            continue
        asker = me if i in (0, 1) else rng.choice(others)
        when = now - timedelta(hours=hours, minutes=rng.randint(0, 50))
        post = CommunityPost(
            kind="help",
            resident_id=asker.id,
            title=title,
            body=body,
            help_kind=kind,
            status="open",
            image_check="ok" if names else "",
            created_at=when,
        )
        _post(db, post, names)
        helpers = rng.sample([r for r in others if r.id != asker.id], 0 if status == "closed" else rng.randint(1, 3))
        if i == 1:
            helpers = [others[2], others[5]]
        lines = []
        for k, h in enumerate(helpers):
            line = CommunityHelpOffer(
                post_id=post.id, resident_id=h.id, created_at=when + timedelta(minutes=10 + k * 15)
            )
            db.add(line)
            db.flush()
            lines.append(line)
            for j, text in enumerate(MESSAGES[: 2 if k else 4]):
                db.add(
                    CommunityMessage(
                        offer_id=line.id,
                        resident_id=h.id if j % 2 == 0 else asker.id,
                        body=text,
                        created_at=line.created_at + timedelta(minutes=j * 3),
                        read_at=None
                        if (i == 0 or (i == 1 and j == 2))
                        else line.created_at + timedelta(minutes=j * 3 + 1),
                    )
                )
        if status in ("taken", "solved") and lines:
            post.status, post.helper_id = status, lines[0].resident_id
        elif status == "closed":
            post.status = "closed"
        if status == "solved" and lines:
            post.solved_at = when + timedelta(hours=2)
            post.thanked = True
            community.profile_of(db, lines[0].helper).points += THANKS_POINTS
            db.add(
                CommunityPointLog(
                    resident_id=lines[0].resident_id,
                    points=THANKS_POINTS,
                    reason=f"帮邻居：{title}"[:60],
                    post_id=post.id,
                    created_at=post.solved_at,
                )
            )
        post.like_count = rng.randint(0, 6)
    db.flush()
