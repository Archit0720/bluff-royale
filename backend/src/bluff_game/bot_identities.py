import hashlib
import secrets

INDIAN_USERNAMES = [
    "rahul07", "abhi_plays", "aryanlive", "rohan321", "vivekraj", "aditya98", "sahilx", "kunaldev",
    "amanbhai", "nishant_k", "ishaanplays", "veerzz", "karthik", "siddharth", "arjunred", "devansh",
    "harshv", "pranavk", "yashking", "mayank_", "shivam07", "ankit", "deepakraj", "gaurav", "sumit",
    "akash", "neeraj", "rishabh", "mohit", "tanishq", "dhruv", "kabir", "rehan", "ayaan", "faizal",
    "imran", "salman", "fardeen", "zayn", "zoya", "mehak", "simran", "neha", "priya", "aisha",
    "sakshi", "pooja", "rhea", "tanya", "diya", "ananya", "isha", "muskaan", "kriti", "nisha",
    "swati", "pallavi", "sonal", "shreya", "kavya", "riya", "anuj", "parth", "utkarsh", "tushar",
    "chirag", "nikhil", "saurabh", "abhishek", "vishal", "alok", "ashish", "rajat", "shubham", "pulkit",
    "sandeep", "manish", "ankush", "gagan", "jitender", "kuldeep", "vineet", "tarun", "amit", "vikram",
    "chetan", "sanjay", "varun", "kiran", "manoj", "naveen", "arav", "laksh", "rudra", "krish",
    "sarthak", "omkar", "tejas", "yug", "advait", "vihaan", "aarav", "atharv", "aarush", "pranay",
    "samarth", "shivansh", "shrey", "aadi", "rohit", "suraj", "piyush", "dinesh", "rakesh", "sachin",
    "prakash", "deepesh", "bhavesh", "hitesh", "rahuldev", "karan", "jay", "mihir", "shlok", "aarif",
    "asad", "arsalan", "danish", "hamza", "huzaifa", "junaid", "noman", "saad", "tabish", "waleed",
    "sufiyan", "wasim", "yusuf", "faisal", "rashid", "qasim", "bilal", "idris", "zain", "adil",
    "tanmay", "vedant", "keshav", "vansh", "hardik", "nisarg", "jenil", "het", "meet", "bhavin",
    "maulik", "naman", "ritik", "ankit_b", "satyam", "abhinav", "bhuvan", "rupesh", "akash_07",
]


BOT_SKILLS = ("cautious", "balanced", "bold", "calculated")


def bot_identity(index: int | None = None, seed: str | None = None):
    if index is None:
        index = secrets.randbelow(len(INDIAN_USERNAMES))
    name = INDIAN_USERNAMES[index % len(INDIAN_USERNAMES)]
    salt = seed or secrets.token_hex(4)
    key = hashlib.sha256(f"{name}:{salt}".encode()).hexdigest()[:12]
    picture = f"https://api.dicebear.com/9.x/notionists/png?seed={key}&size=128"
    skill_index = int(key[:2], 16) % len(BOT_SKILLS)
    return {
        "name": name,
        "username": name,
        "picture": picture,
        "bot": True,
        "skill": BOT_SKILLS[skill_index],
    }
