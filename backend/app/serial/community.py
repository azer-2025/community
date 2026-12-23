"""邻里社区转 JSON（D-118）。名字只给昵称和「1栋 2 单元 / 邻居」，不给门牌号、手机号、居民编号以外的身份信息。

商家发的帖子、回复（D-220）作者显示门店：名字是店名，where 是「商家」，带 store_id（点进周边好店的店铺页）。
"""

from sqlalchemy.orm import Session

from ..models.community import CommunityComment, CommunityHelpOffer, CommunityMessage, CommunityPost, CommunityProfile
from ..models.houses import Resident
from ..models.merchant import MerchantStore
from ..rules.community import HELP_KINDS, HELP_STATUS, NAME_SHOW, TOPICS
from ..services import community, photos
from ..timeutil import iso


def person(resident: Resident, profile: CommunityProfile) -> dict:
    return {
        "id": resident.id,
        "nickname": profile.nickname,
        "where": community.where_of(resident, profile),
        "tone": resident.id % 8,  # 头像底色：同一个人一直同一个颜色
    }


def store_person(store: MerchantStore) -> dict:
    """商家发的帖子、回复的作者：门店。"""
    return {"id": store.id, "nickname": store.name, "where": "商家", "tone": store.id % 8, "store_id": store.id}


def post_author(post: CommunityPost, people: dict[int, CommunityProfile]) -> dict:
    return store_person(post.store) if post.merchant_user_id else person(post.author, people[post.resident_id])


def comment_author(c: CommunityComment, post: CommunityPost, people: dict[int, CommunityProfile]) -> dict:
    """商家只能在跟本店有关的帖子下回复，回复显示这个帖子的门店。"""
    return store_person(post.store) if c.merchant_user_id else person(c.author, people[c.resident_id])


def me_out(resident: Resident, profile: CommunityProfile, unread: int) -> dict:
    return {
        **person(resident, profile),
        "name_show": profile.name_show,
        "name_shows": NAME_SHOW,
        "points": profile.points,
        "unread": unread,
    }


def _base(post: CommunityPost, author: dict, reacted: set[str]) -> dict:
    return {
        "id": post.id,
        "kind": post.kind,
        "title": post.title,
        "topic": post.topic,
        "topic_name": TOPICS.get(post.topic, ""),
        "help_kind": post.help_kind,
        "help_kind_name": HELP_KINDS.get(post.help_kind, ""),
        "status": post.status,
        "status_name": HELP_STATUS.get(post.status, "") if post.kind == "help" else "",
        "pinned": post.pinned,
        "author": author,
        "likes": post.like_count,
        "favs": post.fav_count,
        "comments": post.comment_count,
        "liked": "like" in reacted,
        "faved": "fav" in reacted,
        "hidden": post.hidden,
        "store": {"id": post.store.id, "name": post.store.name} if post.store else None,
        "created_at": iso(post.created_at),
    }


def cards(db: Session, me: Resident, posts: list[CommunityPost]) -> list[dict]:
    """列表卡片：封面缩略图（带宽高，瀑布流按比例排）、标题、作者、点赞数。求助多给正文前几句和配图张数。"""
    people = community.profiles(db, [p.author for p in posts])
    reacted = community.reactions_of(db, me, [p.id for p in posts])
    covers = photos.link_map(db, community.SERVICE, [p.images[0].thumb_id for p in posts if p.images])
    out = []
    for p in posts:
        card = _base(p, post_author(p, people), reacted[p.id])
        if p.images:
            first = p.images[0]
            card["cover"] = {"url": covers[first.thumb_id], "w": first.width, "h": first.height}
        else:
            card["cover"] = None
        card["images"] = len(p.images)
        if p.kind == "help":
            card["excerpt"] = p.body[:60]
        out.append(card)
    return out


def detail(db: Session, me: Resident, post: CommunityPost) -> dict:
    author = post_author(post, community.profiles(db, [post.author]))
    out = _base(post, author, community.reactions_of(db, me, [post.id])[post.id])
    large = photos.links(db, community.SERVICE, [i.file_id for i in post.images])
    thumbs = photos.links(db, community.SERVICE, [i.thumb_id for i in post.images])
    out["body"] = post.body
    out["images"] = [
        {"url": u, "thumb": t, "w": i.width, "h": i.height} for i, u, t in zip(post.images, large, thumbs, strict=True)
    ]
    out["mine"] = post.resident_id == me.id
    if post.kind == "help":
        offers = community.offers_of(db, post)
        people = community.profiles(db, [o.helper for o in offers])
        if post.resident_id == me.id:
            out["offers"] = [
                {"id": o.id, "helper": person(o.helper, people[o.resident_id]), "created_at": iso(o.created_at)}
                for o in offers
            ]
        mine = next((o for o in offers if o.resident_id == me.id), None)
        out["my_offer"] = mine.id if mine else None
        out["offer_count"] = len(offers)
        out["helper"] = next(
            (person(o.helper, people[o.resident_id]) for o in offers if o.resident_id == post.helper_id), None
        )
        out["thanked"] = post.thanked
    return out


def comments_out(db: Session, me: Resident, post: CommunityPost, rows: list[CommunityComment]) -> list[dict]:
    people = community.profiles(db, [c.author for c in rows])
    authors = {c.id: comment_author(c, post, people) for c in rows}
    return [
        {
            "id": c.id,
            "author": authors[c.id],
            "body": c.body,
            "reply_to": c.reply_to,
            "reply_to_name": authors[c.reply_to]["nickname"] if c.reply_to in authors else None,
            "is_author": is_post_author(c, post),
            "can_delete": me.id in (c.resident_id, post.resident_id),
            "created_at": iso(c.created_at),
        }
        for c in rows
    ]


def is_post_author(c: CommunityComment, post: CommunityPost) -> bool:
    """评论是不是发帖的人写的：居民帖看是不是同一位居民，商家帖看是不是商家回的。"""
    if post.merchant_user_id:
        return c.merchant_user_id is not None
    return c.resident_id == post.resident_id


def thread_out(
    db: Session, me: Resident, line: CommunityHelpOffer, post: CommunityPost, rows: list[CommunityMessage]
) -> dict:
    asker = post.author
    other = line.helper if me.id == asker.id else asker
    return {
        "id": line.id,
        "post": {
            "id": post.id,
            "title": post.title,
            "status": post.status,
            "status_name": HELP_STATUS.get(post.status, post.status),
        },
        "me_is_asker": me.id == asker.id,
        "other": person(other, community.profile_of(db, other)),
        "chosen": post.helper_id == line.resident_id,
        "messages": [
            {"id": m.id, "mine": m.resident_id == me.id, "body": m.body, "created_at": iso(m.created_at)} for m in rows
        ],
    }
