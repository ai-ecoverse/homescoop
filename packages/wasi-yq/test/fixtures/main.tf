variable "region" {
  default = "eu-west-1"
}

resource "aws_s3_bucket" "logs" {
  bucket = "example-logs"
  tags = {
    team = "platform"
  }
}
