import { IsArray, IsOptional, IsString } from "class-validator";

export class GenerateSeoDto {
  @IsString()
  product_name!: string;

  @IsString()
  category!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keywords?: string[];
}

