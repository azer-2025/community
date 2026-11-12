"""邻里社区转 JSON（D-118）。名字只给昵称和「1栋 2 单元 / 邻居」，不给门牌号、手机号、居民编号以外的身份信息。"""

from sqlalchemy.orm import Session

from ..models.community import CommunityComment, CommunityHelpOffer, CommunityMessage, CommunityPost, CommunityProfile
from ..models.houses import Resident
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
        "created_at": iso(post.created_at),
    }


def cards(db: Session, me: Resident, posts: list[CommunityPost]) -> list[dict]:
    """列表卡片：封面缩略图（带宽高，瀑布流按比例排）、标题、作者、点赞数。求助多给正文前几句和配图张数。"""
    people = community.profiles(db, [p.author for p in posts])
    reacted = community.reactions_of(db, me, [p.id for p in posts])
    covers = photos.link_map(db, community.SERVICE, [p.images[0].thumb_id for p in posts if p.images])
    out = []
    for p in posts:
        card = _base(p, person(p.author, people[p.resident_id]), reacted[p.id])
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
    author = person(post.author, community.profile_of(db, post.author))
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
    names = {c.id: people[c.resident_id].nickname for c in rows}
    return [
        {
            "id": c.id,
            "author": person(c.author, people[c.resident_id]),
            "body": c.body,
            "reply_to": c.reply_to,
            "reply_to_name": names.get(c.reply_to) if c.reply_to else None,
            "is_author": c.resident_id == post.resident_id,
            "can_delete": me.id in (c.resident_id, post.resident_id),
            "created_at": iso(c.created_at),
        }
        for c in rows
    ]


def thread_out(
    db: Session, me: Resident, line: CommunityHelpOffer, post: CommunityPost, rows: list[CommunityMessage]
) -> dict:
    asker = post.author
    other = line.helper if me.id == asker.id else asker
    return {
        "id": line.id,
        "post": {"id": post.id, "title": post.title, "status": post.status, "status_name": HELP_STATUS[post.status]},
        "me_is_asker": me.id == asker.id,
        "other": person(other, community.profile_of(db, other)),
        "chosen": post.helper_id == line.resident_id,
        "messages": [
            {"id": m.id, "mine": m.resident_id == me.id, "body": m.body, "created_at": iso(m.created_at)} for m in rows
        ],
    }
