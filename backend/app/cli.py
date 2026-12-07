"""Operator CLI.

    python -m app.cli seed                    # plans + simulated nodes (idempotent)
    python -m app.cli create-admin --email a@b.com --name 张三 [--role owner]
    python -m app.cli seed-demo               # clearly-labelled demo data (refuses in production)
    python -m app.cli run-jobs                # one scheduler cycle
"""

import argparse
import getpass
import os
import random
import secrets
import sys
from datetime import timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.security import encrypt_field, hash_password, validate_password_strength
from app.models import (
    Node, Order, Organization, Payment, Plan, ServiceAccount, Subscription, SubscriptionEvent, Ticket, TicketMessage,
    User,
)
from app.models import ProductCategory
from app.models.base import utcnow
from app.services import health
from app.services.billing import plan_snapshot
from app.services.numbering import human_no
from app.services.subscriptions import add_months

PLANS = [
    dict(code="monthly", name="月付", tagline="按月订阅，灵活开始", period_months=1, price_cents=69900,
         intro_price_cents=59900, sort_order=1,
         features=["独享接入凭据，支持随时重置", "多地区节点，按负载分配", "到期前 7 / 3 / 1 天提醒",
                   "工单与微信客服支持", "可随时续费或改为年付"]),
    dict(code="annual", name="年付", tagline="一次开通，全年省心", period_months=12, price_cents=700000, sort_order=2,
         is_featured=True,
         features=["包含月付全部权益", "工单自动标记为优先处理", "全年无需逐月续费", "支持企业抬头收据"]),
]

NODES = [
    dict(code="hk-01", name="香港 01", region="中国香港", capacity=200),
    dict(code="sg-01", name="新加坡 01", region="新加坡", capacity=200),
    dict(code="jp-01", name="东京 01", region="日本", capacity=150),
]


def seed() -> None:
    with SessionLocal() as db:
        cat = db.scalar(select(ProductCategory).where(ProductCategory.code == "network"))
        if cat is None:
            cat = ProductCategory(code="network", name="网络连接服务", sort_order=10)
            db.add(cat); db.flush()
        for p in PLANS:
            if not db.scalar(select(Plan).where(Plan.code == p["code"])):
                db.add(Plan(**p, currency="CNY", category_id=cat.id))
        # Simulated nodes are for development only; in production staff add real nodes (TCP-checked).
        production = get_settings().env == "production"
        if not production:
            for n in NODES:
                if not db.scalar(select(Node).where(Node.code == n["code"])):
                    db.add(Node(**n, check_method="simulated", simulated_state="online", status="online"))
        db.commit()
        health.check_all(db)
    print("✓ 已写入默认套餐" + ("" if production else "与开发用模拟节点"))


def create_admin(email: str, name: str, role: str) -> None:
    password = os.environ.get("PC_ADMIN_PASSWORD") or getpass.getpass("设置管理员密码（至少 10 位）：")
    validate_password_strength(password)
    with SessionLocal() as db:
        existing = db.scalar(select(User).where(User.email == email.lower()))
        if existing:
            existing.role = role
            existing.password_hash = hash_password(password)
            print(f"✓ 已将 {email} 设为 {role} 并更新密码")
        else:
            db.add(User(email=email.lower(), display_name=name, role=role, status="active",
                        password_hash=hash_password(password), account_type="individual", onboarded_at=utcnow()))
            print(f"✓ 已创建 {role}：{email}")
        db.commit()


DEMO_PASSWORD = "DemoPass2026!"  # local development only; seed-demo refuses to run in production


def seed_demo() -> None:
    if get_settings().env == "production":
        sys.exit("生产环境禁止写入演示数据")
    seed()
    rnd = random.Random(42)
    now = utcnow()
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.email == "demo@example.com")):
            print("演示数据已存在，跳过")
            return
        plans = {p.code: p for p in db.scalars(select(Plan))}
        nodes = list(db.scalars(select(Node)))
        pw = hash_password(DEMO_PASSWORD)

        staff = [("owner@example.com", "演示所有者", "owner"), ("support@example.com", "演示客服", "support")]
        for email, name, role in staff:
            db.add(User(email=email, display_name=name, role=role, password_hash=pw, onboarded_at=now, is_demo=True))

        demo = User(email="demo@example.com", display_name="演示客户", password_hash=pw, is_demo=True,
                    wechat_id="demo_wechat", use_case="日常开发：拉取依赖、访问代码托管与云服务控制台",
                    created_at=now - timedelta(days=200), onboarded_at=now - timedelta(days=200))
        db.add(demo)
        db.flush()

        names = ["林知远", "周以宁", "陈默", "许安然", "赵青禾", "王一舟", "沈星河", "苏念", "何予安", "顾北",
                 "宋清欢", "陆遥", "唐晚", "韩照", "程溪"]
        companies = ["山海智能", "青石软件", "远帆数据", None, None, "知行科技", None, "拾光工作室", None, None,
                     "长风云", None, None, "启明实验室", None]
        customers = [demo]
        for i, (nm, co) in enumerate(zip(names, companies)):
            u = User(email=f"demo{i + 1:02d}@example.com", display_name=nm, password_hash=pw, is_demo=True,
                     account_type="enterprise" if co else "individual",
                     created_at=now - timedelta(days=rnd.randint(5, 330)), onboarded_at=now)
            db.add(u)
            db.flush()
            if co:
                org = Organization(name=co, owner_id=u.id, billing_email=u.email)
                db.add(org)
                db.flush()
                u.organization_id = org.id
            customers.append(u)

        def paid_order(u: User, plan: Plan, kind: str, paid_at, sub: Subscription | None) -> Order:
            o = Order(order_no=human_no("PC", paid_at), user_id=u.id, plan_id=plan.id, kind=kind, status="paid",
                      amount_cents=plan.price_cents, period_months=plan.period_months, plan_snapshot=plan_snapshot(plan),
                      expires_at=paid_at + timedelta(minutes=30), paid_at=paid_at, payment_method="mock", is_demo=True,
                      subscription_id=sub.id if sub else None, created_at=paid_at)
            db.add(o)
            db.flush()
            db.add(Payment(order_id=o.id, provider="mock", provider_txn_id="demo_" + secrets.token_hex(8),
                           amount_cents=o.amount_cents, status="succeeded", created_at=paid_at, raw={"demo": True}))
            return o

        for idx, u in enumerate(customers):
            if idx in (9, 13):  # a couple of registered-but-never-purchased customers
                continue
            plan = plans["annual"] if idx % 4 == 1 else plans["monthly"]
            start = u.created_at + timedelta(days=rnd.randint(0, 3))
            sub = Subscription(sub_no=human_no("S", start), user_id=u.id, plan_id=plan.id, status="active",
                               started_at=start, current_period_end=add_months(start, plan.period_months), is_demo=True,
                               label="研发团队" if u.account_type == "enterprise" else None)
            db.add(sub)
            db.flush()
            o = paid_order(u, plan, "new", start, None)
            o.subscription_id = sub.id
            db.add(SubscriptionEvent(subscription_id=sub.id, event="activated", detail={"order_no": o.order_no},
                                     created_at=start))
            # monthly customers renew most months
            while sub.current_period_end < now and (plan.period_months == 12 or rnd.random() < 0.85 or idx == 0):
                paid_at = sub.current_period_end - timedelta(days=rnd.randint(0, 3))
                ro = paid_order(u, plan, "renewal", paid_at, sub)
                sub.current_period_end = add_months(sub.current_period_end, plan.period_months)
                db.add(SubscriptionEvent(subscription_id=sub.id, event="renewed", detail={"order_no": ro.order_no},
                                         created_at=paid_at))
            node = nodes[idx % len(nodes)]
            svc = ServiceAccount(subscription_id=sub.id, node_id=node.id, provider="mock", status="active",
                                 external_ref=f"sim-{node.code}-{sub.sub_no.lower()}",
                                 credential_encrypted=encrypt_field("SIMULATED-" + secrets.token_urlsafe(18)),
                                 credential_rotated_at=start)
            db.add(svc)
            if sub.current_period_end < now:
                sub.status, sub.expired_at, svc.status = "expired", sub.current_period_end, "suspended"
            if idx == 0:
                # demo customer: expiring soon, so reminders & renewal flows are visible
                sub.current_period_end = now + timedelta(days=5)
                sub.status, sub.expired_at, svc.status = "active", None, "active"
            if idx == 5:
                sub.status, sub.suspended_reason, svc.status = "suspended", "演示：账单争议核查中", "suspended"

        # a pending order and a pending bank-transfer order
        u = customers[9]
        db.add(Order(order_no=human_no("PC", now), user_id=u.id, plan_id=plans["annual"].id, kind="new",
                     status="pending", amount_cents=plans["annual"].price_cents, period_months=12,
                     plan_snapshot=plan_snapshot(plans["annual"]), expires_at=now + timedelta(hours=60),
                     payment_method="manual", customer_note="已对公转账，流水尾号 4821", is_demo=True))

        t = Ticket(ticket_no=human_no("T", now), user_id=demo.id, subject="年付是否支持开具企业抬头收据？",
                   category="billing", priority="high", status="open", last_customer_message_at=now, is_demo=True)
        db.add(t)
        db.flush()
        db.add(TicketMessage(ticket_id=t.id, author_id=demo.id,
                             body="你好，我们打算把月付改成年付，想确认一下是否可以开具公司抬头的收据，谢谢。"))
        t2 = Ticket(ticket_no=human_no("T", now - timedelta(days=3)), user_id=customers[3].id,
                    subject="连接偶尔变慢", category="technical", status="pending_customer", is_demo=True,
                    last_customer_message_at=now - timedelta(days=3), last_staff_message_at=now - timedelta(days=2))
        db.add(t2)
        db.flush()
        db.add(TicketMessage(ticket_id=t2.id, author_id=customers[3].id, body="这两天下午偶尔会变慢，不知道是什么原因。"))
        support_user = db.scalar(select(User).where(User.email == "support@example.com"))
        db.add(TicketMessage(ticket_id=t2.id, author_id=support_user.id,
                             body="你好，我们已检查所在节点，负载正常。方便提供一下变慢的大致时间段吗？我们会进一步排查。"))
        db.commit()
    print("✓ 已写入演示数据（所有记录均标记为演示数据）")
    print("  演示账号（仅限本地开发）：demo@example.com / owner@example.com / support@example.com")
    print(f"  统一密码见 app/cli.py 中的 DEMO_PASSWORD")


def main() -> None:
    p = argparse.ArgumentParser(prog="python -m app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("seed")
    a = sub.add_parser("create-admin")
    a.add_argument("--email", required=True)
    a.add_argument("--name", default="管理员")
    a.add_argument("--role", default="owner", choices=["owner", "admin", "support"])
    sub.add_parser("seed-demo")
    sub.add_parser("run-jobs")
    args = p.parse_args()
    if args.cmd == "seed":
        seed()
    elif args.cmd == "create-admin":
        create_admin(args.email, args.name, args.role)
    elif args.cmd == "seed-demo":
        seed_demo()
    elif args.cmd == "run-jobs":
        from app.services.jobs import run_cycle
        print(run_cycle())


if __name__ == "__main__":
    main()
