import secrets

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.demo import ACCOUNTS, demo_is_safe, not_in_demo
from app.limits import client_ip, forget, short_hash, take
from app.models import User
from app.schemas import DemoLoginIn, LoginIn, MeOut, RegisterIn, TokenOut
from app.security import create_token, current_user, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Checked when the email is unknown, so that answer takes as long as a wrong password.
DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def me_of(user: User) -> MeOut:
    return MeOut(name=user.name, email=user.email, role=user.role, demo=get_settings().demo_mode)


def signed_in(user: User) -> TokenOut:
    return TokenOut(access_token=create_token(user), **me_of(user).model_dump())


@router.post("/register", response_model=TokenOut, status_code=201, dependencies=[Depends(not_in_demo)])
def register(body: RegisterIn, request: Request, db: Session = Depends(get_db)) -> TokenOut:
    take(db, f"register:{client_ip(request)}", 10)
    user = User(name=body.name, email=body.email, password_hash=hash_password(body.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "This email is already registered") from None
    return signed_in(user)


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)) -> TokenOut:
    ip, who = client_ip(request), short_hash(body.email)
    # Tight for one person on one account, looser across accounts or addresses.
    pair = f"login:{who}:{ip}"
    take(db, pair, 5)
    by_ip = take(db, f"login-ip:{ip}", 20)
    by_email = take(db, f"login-email:{who}", 50)
    user = db.scalar(select(User).where(User.email == body.email))
    correct = verify_password(body.password, user.password_hash if user else DUMMY_HASH)
    if user is None or not correct:
        raise HTTPException(401, "Wrong email or password")
    # Only failures should count.
    forget(db, by_ip, by_email, key=pair)
    return signed_in(user)


@router.post("/demo", response_model=TokenOut)
def demo_login(body: DemoLoginIn, db: Session = Depends(get_db)) -> TokenOut:
    """One-click login for the public demo. Does not exist anywhere else."""
    if not demo_is_safe(db):
        raise HTTPException(404, "Not found")
    user = db.scalar(select(User).where(User.email == ACCOUNTS[body.who]))
    if user is None:
        raise HTTPException(404, "The demo data is not loaded")
    return signed_in(user)


@router.get("/me", response_model=MeOut)
def me(user: User = Depends(current_user)) -> MeOut:
    return me_of(user)
